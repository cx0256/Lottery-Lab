//! Unified Happy 8 (快乐8), Jingcai Football (竞彩足球), and Cloudflare D1 Cloud Sync hub.
//!
//! Works 100% offline/standalone against local SQLite + direct official data sources,
//! and seamlessly syncs bidirectionally with an authenticated `happy-eight-pocket`
//! Cloudflare Worker / Pages deployment when connected.

use std::collections::{BTreeMap, HashSet};
use std::time::Duration;

use chrono::{Duration as ChronoDuration, TimeZone, Utc};
use reqwest::header::{ACCEPT, CONTENT_TYPE, COOKIE, ORIGIN, REFERER, SET_COOKIE};
use reqwest::{redirect::Policy, Client, Method};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{Row, SqlitePool};

use crate::errors::{AppError, AppResult};
use crate::time_utils::{beijing_offset, now_beijing, now_beijing_iso};

const DEFAULT_CLOUD_URL: &str = "https://happy-eight-pocket-pages.pages.dev";
const SETTING_CLOUD_URL: &str = "pocket_cloud_base_url";
const SETTING_CLOUD_COOKIE: &str = "secret_pocket_cloud_cookie";
const SETTING_CLOUD_DEVICE_TOKEN: &str = "secret_pocket_cloud_device_token";
const SETTING_CLOUD_LAST_SYNC: &str = "pocket_cloud_last_sync";

const ZHCW_URL: &str = "https://jc.zhcw.com/port/client_json.php";
const ZHCW_KL8_REFERER: &str = "https://www.zhcw.com/kl8/";
const HUINIAO_URL: &str = "https://api.huiniao.top/interface/home/lotteryHistory";
const SPORTTERY_FEEDS: &[&str] = &[
    "https://webapi.sporttery.cn/gateway/jc/football/getMatchCalculatorV1.qry?channel=c&isFix=0",
    "https://webapi.sporttery.cn/gateway/uniform/football/getMatchCalculatorV1.qry?channel=c&isFix=0",
];
const SPORTTERY_RESULT_API: &str =
    "https://webapi.sporttery.cn/gateway/uniform/football/getUniformMatchResultV1.qry";

fn now_millis() -> i64 {
    Utc::now().timestamp_millis()
}

fn direct_client(timeout_secs: u64) -> AppResult<Client> {
    Client::builder()
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36")
        .build()
        .map_err(AppError::from)
}

fn no_redirect_client(timeout_secs: u64) -> AppResult<Client> {
    Client::builder()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent("LotteryLab-Mobile/0.3")
        .build()
        .map_err(AppError::from)
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for &b in input.as_bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

async fn get_setting(pool: &SqlitePool, key: &str) -> AppResult<Option<String>> {
    let row = sqlx::query("SELECT value FROM app_settings WHERE key = ?")
        .bind(key)
        .fetch_optional(pool)
        .await?;
    Ok(row.and_then(|r| r.try_get::<String, _>("value").ok()).filter(|s| !s.is_empty()))
}

async fn set_setting(pool: &SqlitePool, key: &str, value: &str) -> AppResult<()> {
    let now = now_beijing_iso();
    sqlx::query(
        r#"
        INSERT INTO app_settings (key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
        "#,
    )
    .bind(key)
    .bind(value)
    .bind(&now)
    .execute(pool)
    .await?;
    Ok(())
}

async fn delete_setting(pool: &SqlitePool, key: &str) -> AppResult<()> {
    sqlx::query("DELETE FROM app_settings WHERE key = ?")
        .bind(key)
        .execute(pool)
        .await?;
    Ok(())
}

fn normalize_base_url(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let candidate = if trimmed.is_empty() {
        DEFAULT_CLOUD_URL
    } else {
        trimmed
    };
    let parsed = reqwest::Url::parse(candidate)
        .map_err(|_| AppError::Config("云端地址格式无效，请填写以 https:// 开头的地址".to_string()))?;
    if parsed.scheme() != "https" && parsed.host_str() != Some("localhost") && parsed.host_str() != Some("127.0.0.1") {
        return Err(AppError::Config("云端地址必须使用 https:// 协议".to_string()));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| AppError::Config("云端地址缺少域名".to_string()))?;
    let port_part = parsed.port().map(|p| format!(":{p}")).unwrap_or_default();
    Ok(format!("{}://{}{}", parsed.scheme(), host, port_part))
}

fn parse_credential_input(base_url_input: &str, credential_input: &str) -> AppResult<(String, String, bool)> {
    let cred = credential_input.trim();
    if cred.starts_with("http://") || cred.starts_with("https://") {
        let parsed = reqwest::Url::parse(cred)
            .map_err(|_| AppError::Config("启用链接格式无效".to_string()))?;
        let extracted_origin = format!(
            "{}://{}{}",
            parsed.scheme(),
            parsed.host_str().unwrap_or(""),
            parsed.port().map(|p| format!(":{p}")).unwrap_or_default()
        );
        let base = if base_url_input.trim().is_empty() {
            normalize_base_url(&extracted_origin)?
        } else {
            normalize_base_url(base_url_input)?
        };
        let hash_token = parsed.fragment().unwrap_or("").trim().to_lowercase();
        if hash_token.len() == 64 && hash_token.chars().all(|c| c.is_ascii_hexdigit()) {
            return Ok((base, hash_token, true));
        }
        for (k, v) in parsed.query_pairs() {
            let candidate = v.trim().to_lowercase();
            if k == "token" && candidate.len() == 64 && candidate.chars().all(|c| c.is_ascii_hexdigit()) {
                return Ok((base, candidate, true));
            }
        }
        return Err(AppError::Config(
            "启用链接中未找到 64 位激活令牌，请复制完整的一次性启用链接".to_string(),
        ));
    }

    let base = normalize_base_url(base_url_input)?;
    let lower = cred.to_lowercase();
    if lower.len() == 64 && lower.chars().all(|c| c.is_ascii_hexdigit()) {
        return Ok((base, lower, true));
    }
    if cred.is_empty() {
        return Err(AppError::Config(
            "请粘贴一次性启用链接、64位设备凭证或访问密码".to_string(),
        ));
    }
    Ok((base, cred.to_string(), false))
}

fn extract_pocket_cookie(headers: &reqwest::header::HeaderMap) -> Option<String> {
    for val in headers.get_all(SET_COOKIE).iter() {
        if let Ok(raw) = val.to_str() {
            let first = raw.split(';').next().unwrap_or("").trim();
            if first.starts_with("__Host-pocket-session=") && first.len() > "__Host-pocket-session=".len() {
                return Some(first.to_string());
            }
        }
    }
    None
}

// ============================================================================
// 1. Happy 8 Sales, Official Draws & Local/Cloud Ledger
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Kl8SalesDto {
    pub issue: String,
    pub sale_end_time: String,
    pub source: String,
    pub estimated_deadline: bool,
    pub fetched_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Kl8DrawDto {
    pub issue: String,
    pub date: String,
    pub numbers: Vec<i64>,
    pub top: Option<f64>,
    pub awards: BTreeMap<String, f64>,
    pub awards_confirmed: bool,
    pub manual: bool,
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Kl8BetDto {
    pub id: String,
    pub issue: Option<String>,
    #[serde(default)]
    pub draft: bool,
    pub rows: Vec<Vec<i64>>,
    pub time: i64,
    #[serde(default)]
    pub synced: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Kl8LedgerDto {
    pub bets: Vec<Kl8BetDto>,
    pub draws: BTreeMap<String, Kl8DrawDto>,
    pub cloud_connected: bool,
    pub last_sync_at: Option<String>,
}

fn strip_jsonp<'a>(raw: &'a str, callback: &str) -> Option<&'a str> {
    let trimmed = raw.trim().trim_end_matches(';').trim();
    let prefix = format!("{callback}(");
    if trimmed.starts_with(&prefix) && trimmed.ends_with(')') {
        Some(&trimmed[prefix.len()..trimmed.len() - 1])
    } else {
        None
    }
}

pub async fn kl8_current_sales(pool: &SqlitePool) -> AppResult<Kl8SalesDto> {
    let client = direct_client(8)?;

    // 1. Official ZHCW sales endpoint
    if let Ok(resp) = client
        .get(ZHCW_URL)
        .query(&[
            ("transactionType", "10001004"),
            ("lotteryId", "6"),
            ("callback", "kl8data"),
        ])
        .header(REFERER, ZHCW_KL8_REFERER)
        .send()
        .await
    {
        if let Ok(text) = resp.text().await {
            if let Some(json_str) = strip_jsonp(&text, "kl8data") {
                if let Ok(val) = serde_json::from_str::<Value>(json_str) {
                    if val.get("resCode").and_then(|v| v.as_str()) == Some("000000") {
                        let issue = val.get("issue").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        let sale_end = val.get("saleEndTime").and_then(|v| v.as_str()).unwrap_or("").to_string();
                        if issue.len() == 7 && issue.starts_with("20") && sale_end.len() >= 16 {
                            return Ok(Kl8SalesDto {
                                issue,
                                sale_end_time: sale_end,
                                source: "中彩网官方".to_string(),
                                estimated_deadline: false,
                                fetched_at: now_millis(),
                            });
                        }
                    }
                }
            }
        }
    }

    // 2. Backup Huiniao endpoint
    if let Ok(resp) = client
        .get(HUINIAO_URL)
        .query(&[("type", "klb"), ("page", "1"), ("limit", "1")])
        .header(REFERER, "https://api.huiniao.top/")
        .send()
        .await
    {
        if let Ok(val) = resp.json::<Value>().await {
            if let Some(last) = val.pointer("/data/last") {
                let code_str = last.get("code").and_then(|v| v.as_str()).unwrap_or("");
                let next_code_str = last.get("next_code").and_then(|v| v.as_str()).unwrap_or("");
                let day_str = last.get("day").and_then(|v| v.as_str()).unwrap_or("");
                if let (Ok(last_code), Ok(draw_date)) = (
                    code_str.parse::<i64>(),
                    chrono::NaiveDate::parse_from_str(day_str, "%Y-%m-%d"),
                ) {
                    let bj_now = now_beijing();
                    let today = bj_now.date_naive();
                    let elapsed = (today - draw_date).num_days();
                    if (0..=15).contains(&elapsed) {
                        let next_code = next_code_str.parse::<i64>().unwrap_or(last_code + 1);
                        let mut est_issue = next_code + elapsed - 1;
                        let mut target_date = today;
                        let nine_pm = target_date
                            .and_hms_opt(21, 0, 0)
                            .and_then(|dt| beijing_offset().from_local_datetime(&dt).single());
                        if let Some(deadline) = nine_pm {
                            if bj_now >= deadline {
                                target_date += ChronoDuration::days(1);
                                est_issue += 1;
                            }
                        }
                        return Ok(Kl8SalesDto {
                            issue: est_issue.to_string(),
                            sale_end_time: format!("{} 21:00:00", target_date.format("%Y-%m-%d")),
                            source: "备用源推算".to_string(),
                            estimated_deadline: true,
                            fetched_at: now_millis(),
                        });
                    }
                }
            }
        }
    }

    // 3. Cloud fallback if configured
    if let Ok(val) = cloud_request_inner(pool, "/current", Method::GET, None, false).await {
        let issue = val.get("issue").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let sale_end = val.get("saleEndTime").and_then(|v| v.as_str()).unwrap_or("").to_string();
        if !issue.is_empty() && !sale_end.is_empty() {
            return Ok(Kl8SalesDto {
                issue,
                sale_end_time: sale_end,
                source: "云端服务".to_string(),
                estimated_deadline: val.get("estimatedDeadline").and_then(|v| v.as_bool()).unwrap_or(false),
                fetched_at: now_millis(),
            });
        }
    }

    Err(AppError::Http("暂未取得快乐8当期销售期号，可直接生成选号保存草稿".to_string()))
}

fn parse_kl8_prize_grades(details: Option<&Vec<Value>>) -> (Option<f64>, BTreeMap<String, f64>, bool) {
    let mut top: Option<f64> = None;
    let mut awards = BTreeMap::new();
    if let Some(items) = details {
        for g in items {
            let etc = g.get("awardEtc").or_else(|| g.get("type")).and_then(|v| v.as_str()).unwrap_or("");
            let money_val = g
                .pointer("/baseBetWinner/awardMoney")
                .or_else(|| g.get("typemoney"));
            let amount = match money_val {
                Some(Value::Number(n)) => n.as_f64(),
                Some(Value::String(s)) => s.replace(',', "").trim().parse::<f64>().ok(),
                _ => None,
            };
            let Some(amount) = amount.filter(|&a| a > 0.0) else {
                continue;
            };
            let lower = etc.to_lowercase();
            if let Some(hit_str) = lower.strip_prefix("x10z") {
                if let Ok(hits) = hit_str.parse::<u8>() {
                    if matches!(hits, 0 | 5 | 6 | 7 | 8 | 9 | 10) {
                        if hits == 10 && amount <= 5_000_000.0 {
                            top = Some(amount);
                        } else if hits < 10 {
                            awards.insert(hits.to_string(), amount);
                        }
                    }
                }
            }
        }
    }
    // 选十除头奖外共 6 档固定奖（0/5/6/7/8/9），全部出现才算奖金确认。
    let confirmed = awards.len() == 6;
    (top, awards, confirmed)
}

fn validate_kl8_twenty(nums: &[i64]) -> bool {
    if nums.len() != 20 {
        return false;
    }
    let mut seen = HashSet::with_capacity(20);
    for &n in nums {
        if !(1..=80).contains(&n) || !seen.insert(n) {
            return false;
        }
    }
    true
}

pub async fn kl8_sync_draws_inner(pool: &SqlitePool, limit: usize) -> AppResult<usize> {
    let client = direct_client(12)?;
    let page_size = limit.clamp(1, 200).to_string();
    let mut fetched_draws: Vec<Kl8DrawDto> = Vec::new();

    // 1. Official ZHCW KL8 history
    if let Ok(resp) = client
        .get(ZHCW_URL)
        .query(&[
            ("transactionType", "10001001"),
            ("lotteryId", "6"),
            ("issueCount", page_size.as_str()),
            ("pageNum", "1"),
            ("pageSize", page_size.as_str()),
            ("type", "0"),
            ("callback", "kl8data"),
        ])
        .header(REFERER, ZHCW_KL8_REFERER)
        .send()
        .await
    {
        if let Ok(text) = resp.text().await {
            if let Some(json_str) = strip_jsonp(&text, "kl8data") {
                if let Ok(val) = serde_json::from_str::<Value>(json_str) {
                    if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
                        for row in arr {
                            let issue = row.get("issue").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                            let date = row.get("openTime").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                            let raw_nums = row.get("frontWinningNum").and_then(|v| v.as_str()).unwrap_or("");
                            let mut nums: Vec<i64> = raw_nums
                                .split(|c: char| c.is_whitespace() || c == ',')
                                .filter(|s| !s.is_empty())
                                .filter_map(|s| s.parse::<i64>().ok())
                                .collect();
                            nums.sort_unstable();
                            if issue.len() == 7 && validate_kl8_twenty(&nums) {
                                let (top, awards, confirmed) =
                                    parse_kl8_prize_grades(row.get("winnerDetails").and_then(|v| v.as_array()));
                                fetched_draws.push(Kl8DrawDto {
                                    issue,
                                    date: if date.is_empty() { now_beijing().format("%Y-%m-%d").to_string() } else { date },
                                    numbers: nums,
                                    top,
                                    awards,
                                    awards_confirmed: confirmed,
                                    manual: false,
                                    source: Some("中彩网官方".to_string()),
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    // 2. Backup Huiniao KL8 history if official returned nothing
    if fetched_draws.is_empty() {
        if let Ok(resp) = client
            .get(HUINIAO_URL)
            .query(&[("type", "klb"), ("page", "1"), ("limit", page_size.as_str())])
            .header(REFERER, "https://api.huiniao.top/")
            .send()
            .await
        {
            if let Ok(val) = resp.json::<Value>().await {
                if let Some(arr) = val.pointer("/data/data/list").and_then(|v| v.as_array()) {
                    let fields = [
                        "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
                        "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen",
                        "eighteen", "nineteen", "twenty",
                    ];
                    for row in arr {
                        let issue = row.get("code").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                        let date = row.get("day").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
                        let mut nums: Vec<i64> = fields
                            .iter()
                            .filter_map(|f| row.get(*f))
                            .filter_map(|v| v.as_str().and_then(|s| s.parse::<i64>().ok()).or_else(|| v.as_i64()))
                            .collect();
                        nums.sort_unstable();
                        if issue.len() == 7 && validate_kl8_twenty(&nums) {
                            fetched_draws.push(Kl8DrawDto {
                                issue,
                                date: if date.is_empty() { now_beijing().format("%Y-%m-%d").to_string() } else { date },
                                numbers: nums,
                                top: None,
                                awards: BTreeMap::new(),
                                awards_confirmed: false,
                                manual: false,
                                source: Some("慧鸟备用源".to_string()),
                            });
                        }
                    }
                }
            }
        }
    }

    if fetched_draws.is_empty() {
        return Err(AppError::Http("暂未获取到快乐8开奖历史".to_string()));
    }

    upsert_kl8_draws(pool, &fetched_draws).await
}

async fn upsert_kl8_draws(pool: &SqlitePool, draws: &[Kl8DrawDto]) -> AppResult<usize> {
    let now_ms = now_millis();
    let fetched_iso = now_beijing_iso();
    let mut tx = pool.begin().await?;
    let mut upserted = 0usize;

    for d in draws {
        if !validate_kl8_twenty(&d.numbers) {
            continue;
        }
        let existing = sqlx::query("SELECT manual, top_prize, awards_json FROM happy8_draws WHERE issue = ?")
            .bind(&d.issue)
            .fetch_optional(&mut *tx)
            .await?;

        if let Some(ex) = existing {
            let is_manual: i64 = ex.try_get("manual").unwrap_or(0);
            if is_manual != 0 && !d.manual {
                continue;
            }
            let prev_top: Option<f64> = ex.try_get("top_prize").ok().flatten();
            let prev_awards_str: String = ex.try_get("awards_json").unwrap_or_else(|_| "{}".to_string());
            let mut merged_awards: BTreeMap<String, f64> = serde_json::from_str(&prev_awards_str).unwrap_or_default();
            for (k, v) in &d.awards {
                merged_awards.insert(k.clone(), *v);
            }
            let merged_top = d.top.or(prev_top);
            // 奖级合并后 6 档固定奖齐全才算确认，避免仅拿到头奖就停止重试；
            // 手动录入没有固定奖级，沿用其自身的确认标记。
            let confirmed = if d.manual {
                d.awards_confirmed || merged_awards.len() == 6
            } else {
                merged_awards.len() == 6
            };

            sqlx::query(
                r#"
                UPDATE happy8_draws
                SET draw_date = ?, numbers_json = ?, top_prize = ?, awards_json = ?,
                    awards_confirmed = ?, manual = ?, source_name = ?, updated_at = ?
                WHERE issue = ?
                "#,
            )
            .bind(&d.date)
            .bind(serde_json::to_string(&d.numbers)?)
            .bind(merged_top)
            .bind(serde_json::to_string(&merged_awards)?)
            .bind(if confirmed { 1_i64 } else { 0_i64 })
            .bind(if d.manual { 1_i64 } else { 0_i64 })
            .bind(&d.source)
            .bind(now_ms)
            .bind(&d.issue)
            .execute(&mut *tx)
            .await?;
        } else {
            let confirmed = if d.manual {
                d.awards_confirmed
            } else {
                d.awards.len() == 6
            };
            sqlx::query(
                r#"
                INSERT INTO happy8_draws (issue, draw_date, numbers_json, top_prize, awards_json, awards_confirmed, manual, source_name, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                "#,
            )
            .bind(&d.issue)
            .bind(&d.date)
            .bind(serde_json::to_string(&d.numbers)?)
            .bind(d.top)
            .bind(serde_json::to_string(&d.awards)?)
            .bind(if confirmed { 1_i64 } else { 0_i64 })
            .bind(if d.manual { 1_i64 } else { 0_i64 })
            .bind(&d.source)
            .bind(now_ms)
            .execute(&mut *tx)
            .await?;
            upserted += 1;
        }

        // Mirror into generic `draws` table so BacktestsPage can also load `kl8` history!
        let generic_numbers = serde_json::to_string(&json!({ "balls": d.numbers }))?;
        sqlx::query(
            r#"
            INSERT INTO draws (lottery_type, issue, draw_date, numbers, source_name, source_url, fetched_at)
            VALUES ('kl8', ?, ?, ?, ?, ?, ?)
            ON CONFLICT(lottery_type, issue) DO UPDATE SET numbers = excluded.numbers, draw_date = excluded.draw_date
            "#,
        )
        .bind(&d.issue)
        .bind(&d.date)
        .bind(generic_numbers)
        .bind(d.source.as_deref().unwrap_or("中彩网"))
        .bind(Some(ZHCW_URL))
        .bind(&fetched_iso)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;
    Ok(upserted)
}

pub async fn kl8_get_ledger(pool: &SqlitePool) -> AppResult<Kl8LedgerDto> {
    let bet_rows = sqlx::query(
        r#"
        SELECT id, issue, draft, rows_json, bet_time, synced
        FROM happy8_bets
        WHERE deleted = 0
        ORDER BY bet_time DESC
        LIMIT 2000
        "#,
    )
    .fetch_all(pool)
    .await?;

    let mut bets = Vec::with_capacity(bet_rows.len());
    for r in bet_rows {
        let rows_str: String = r.try_get("rows_json")?;
        let rows: Vec<Vec<i64>> = serde_json::from_str(&rows_str).unwrap_or_default();
        let draft_int: i64 = r.try_get("draft").unwrap_or(0);
        let synced_int: i64 = r.try_get("synced").unwrap_or(0);
        bets.push(Kl8BetDto {
            id: r.try_get("id")?,
            issue: r.try_get("issue")?,
            draft: draft_int != 0,
            rows,
            time: r.try_get("bet_time")?,
            synced: synced_int != 0,
        });
    }

    let draw_rows = sqlx::query(
        r#"
        SELECT issue, draw_date, numbers_json, top_prize, awards_json, awards_confirmed, manual, source_name
        FROM happy8_draws
        ORDER BY issue DESC
        LIMIT 1000
        "#,
    )
    .fetch_all(pool)
    .await?;

    let mut draws = BTreeMap::new();
    for r in draw_rows {
        let issue: String = r.try_get("issue")?;
        let nums_str: String = r.try_get("numbers_json")?;
        let awards_str: String = r.try_get("awards_json")?;
        let confirmed_int: i64 = r.try_get("awards_confirmed").unwrap_or(0);
        let manual_int: i64 = r.try_get("manual").unwrap_or(0);
        draws.insert(
            issue.clone(),
            Kl8DrawDto {
                issue,
                date: r.try_get("draw_date")?,
                numbers: serde_json::from_str(&nums_str).unwrap_or_default(),
                top: r.try_get::<Option<f64>, _>("top_prize").ok().flatten(),
                awards: serde_json::from_str(&awards_str).unwrap_or_default(),
                awards_confirmed: confirmed_int != 0,
                manual: manual_int != 0,
                source: r.try_get("source_name").ok().flatten(),
            },
        );
    }

    let cloud_connected = get_setting(pool, SETTING_CLOUD_COOKIE).await?.is_some()
        || get_setting(pool, SETTING_CLOUD_DEVICE_TOKEN).await?.is_some();
    let last_sync_at = get_setting(pool, SETTING_CLOUD_LAST_SYNC).await?;

    Ok(Kl8LedgerDto {
        bets,
        draws,
        cloud_connected,
        last_sync_at,
    })
}

pub async fn kl8_save_bet(pool: &SqlitePool, mut bet: Kl8BetDto) -> AppResult<Kl8BetDto> {
    if bet.rows.is_empty() || bet.rows.len() > 50 {
        return Err(AppError::Config("快乐8每次保存注数须在 1 至 50 注之间".to_string()));
    }
    for row in &mut bet.rows {
        row.sort_unstable();
        let unique: HashSet<i64> = row.iter().copied().collect();
        if row.len() != 10 || unique.len() != 10 || row.iter().any(|&n| !(1..=80).contains(&n)) {
            return Err(AppError::Config("选十每注须为 10 个不重复的 1–80 号码".to_string()));
        }
    }
    if bet.time <= 0 {
        bet.time = now_millis();
    }
    if bet.issue.as_deref().unwrap_or("").is_empty() {
        bet.issue = None;
        bet.draft = true;
    }

    let now_ms = now_millis();
    sqlx::query(
        r#"
        INSERT INTO happy8_bets (id, issue, draft, rows_json, bet_time, synced, deleted, updated_at)
        VALUES (?, ?, ?, ?, ?, 0, 0, ?)
        ON CONFLICT(id) DO UPDATE SET
            issue = excluded.issue,
            draft = excluded.draft,
            rows_json = excluded.rows_json,
            deleted = 0,
            updated_at = excluded.updated_at
        "#,
    )
    .bind(&bet.id)
    .bind(&bet.issue)
    .bind(if bet.draft { 1_i64 } else { 0_i64 })
    .bind(serde_json::to_string(&bet.rows)?)
    .bind(bet.time)
    .bind(now_ms)
    .execute(pool)
    .await?;

    // Best-effort push to Cloud D1 if connected
    let cloud_payload = json!({
        "bet": {
            "id": bet.id,
            "issue": bet.issue,
            "draft": bet.draft,
            "rows": bet.rows,
            "time": bet.time,
        }
    });
    if cloud_request_inner(pool, "/happy8-records/save", Method::POST, Some(cloud_payload), true)
        .await
        .is_ok()
    {
        let _ = sqlx::query("UPDATE happy8_bets SET synced = 1 WHERE id = ?")
            .bind(&bet.id)
            .execute(pool)
            .await;
        bet.synced = true;
    }

    Ok(bet)
}

pub async fn kl8_delete_bets(pool: &SqlitePool, ids: Vec<String>) -> AppResult<usize> {
    let now_ms = now_millis();
    let mut deleted = 0usize;
    for id in &ids {
        let res = sqlx::query(
            "UPDATE happy8_bets SET deleted = 1, synced = 0, updated_at = ? WHERE id = ? AND deleted = 0",
        )
        .bind(now_ms)
        .bind(id)
        .execute(pool)
        .await?;
        deleted += res.rows_affected() as usize;
    }

    if !ids.is_empty() {
        let payload = json!({ "upserts": [], "deletedIds": ids, "draws": {} });
        if cloud_request_inner(pool, "/happy8-records", Method::POST, Some(payload), true)
            .await
            .is_ok()
        {
            for id in &ids {
                let _ = sqlx::query("UPDATE happy8_bets SET synced = 1 WHERE id = ?")
                    .bind(id)
                    .execute(pool)
                    .await;
            }
        }
    }

    Ok(deleted)
}

#[derive(Debug, Deserialize)]
pub struct Kl8ManualDrawInput {
    pub issue: String,
    pub numbers: Vec<i64>,
    pub top: Option<f64>,
}

pub async fn kl8_save_manual_draw(pool: &SqlitePool, input: Kl8ManualDrawInput) -> AppResult<Kl8DrawDto> {
    let mut nums = input.numbers;
    nums.sort_unstable();
    if input.issue.len() != 7 || !input.issue.starts_with("20") || !validate_kl8_twenty(&nums) {
        return Err(AppError::Config("请填写 7 位期号与 20 个不重复的 1–80 开奖号码".to_string()));
    }
    let dto = Kl8DrawDto {
        issue: input.issue.clone(),
        date: now_beijing().format("%Y-%m-%d").to_string(),
        numbers: nums,
        top: input.top.filter(|&v| v > 0.0 && v <= 5_000_000.0),
        awards: BTreeMap::new(),
        awards_confirmed: input.top.is_some(),
        manual: true,
        source: Some("手动录入".to_string()),
    };
    upsert_kl8_draws(pool, &[dto.clone()]).await?;

    let mut cloud_draws = serde_json::Map::new();
    cloud_draws.insert(
        dto.issue.clone(),
        json!({
            "numbers": dto.numbers,
            "top": dto.top,
            "awards": dto.awards,
            "manual": true,
            "awardsConfirmed": dto.awards_confirmed,
        }),
    );
    let _ = cloud_request_inner(
        pool,
        "/happy8-records",
        Method::POST,
        Some(json!({ "upserts": [], "deletedIds": [], "draws": cloud_draws })),
        true,
    )
    .await;

    Ok(dto)
}

// ============================================================================
// 2. Jingcai Football Direct Feed, Results & Plans
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JcResultDto {
    #[serde(rename = "matchId")]
    pub match_id: String,
    #[serde(rename = "matchDate")]
    pub match_date: Option<String>,
    pub home: i64,
    pub away: i64,
    #[serde(rename = "halfHome")]
    pub half_home: Option<i64>,
    #[serde(rename = "halfAway")]
    pub half_away: Option<i64>,
    pub status: String,
    pub manual: bool,
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JcLedgerDto {
    pub plans: Vec<Value>,
    pub results: BTreeMap<String, JcResultDto>,
    pub cloud_connected: bool,
}

pub async fn jc_fetch_feed(pool: &SqlitePool) -> AppResult<Value> {
    let client = direct_client(10)?;
    for &url in SPORTTERY_FEEDS {
        if let Ok(resp) = client
            .get(url)
            .header(REFERER, "https://www.sporttery.cn/")
            .header(ACCEPT, "application/json")
            .send()
            .await
        {
            if let Ok(mut raw) = resp.json::<Value>().await {
                if raw.get("success").and_then(|v| v.as_bool()) == Some(true) {
                    let mut official_offline = false;
                    if raw.pointer("/value/matchInfoList").and_then(|v| v.as_array()).is_none() {
                        let off_status = raw
                            .pointer("/value/vtoolsConfig/offLineSaleStatus")
                            .and_then(|v| v.as_i64())
                            .unwrap_or(0);
                        if off_status == 1 {
                            if let Some(val_obj) = raw.get_mut("value").and_then(|v| v.as_object_mut()) {
                                val_obj.insert("matchInfoList".to_string(), json!([]));
                                official_offline = true;
                            }
                        } else {
                            continue;
                        }
                    }
                    let last_update = raw
                        .pointer("/value/lastUpdateTime")
                        .cloned()
                        .unwrap_or(Value::Null);
                    return Ok(json!({
                        "value": raw.get("value").cloned().unwrap_or_else(|| json!({"matchInfoList": []})),
                        "source": "中国竞彩网官方直连",
                        "fetchedAt": now_millis(),
                        "lastUpdateTime": last_update,
                        "officialOffline": official_offline,
                    }));
                }
            }
        }
    }

    if let Ok(cloud_feed) = cloud_request_inner(pool, "/football-feed", Method::GET, None, false).await {
        if cloud_feed.pointer("/value/matchInfoList").is_some() {
            return Ok(cloud_feed);
        }
    }

    Err(AppError::Http("暂未获取到竞彩足球官方赛单，请检查网络后刷新".to_string()))
}

pub async fn jc_get_ledger(pool: &SqlitePool) -> AppResult<JcLedgerDto> {
    let plan_rows = sqlx::query(
        "SELECT plan_json FROM football_plans WHERE deleted = 0 ORDER BY plan_time DESC LIMIT 1000",
    )
    .fetch_all(pool)
    .await?;

    let mut plans = Vec::with_capacity(plan_rows.len());
    for r in plan_rows {
        let s: String = r.try_get("plan_json")?;
        if let Ok(val) = serde_json::from_str::<Value>(&s) {
            plans.push(val);
        }
    }

    let res_rows = sqlx::query(
        r#"
        SELECT match_id, match_date, home_score, away_score, half_home, half_away, status, manual, source_name
        FROM football_results
        "#,
    )
    .fetch_all(pool)
    .await?;

    let mut results = BTreeMap::new();
    for r in res_rows {
        let match_id: String = r.try_get("match_id")?;
        let manual_int: i64 = r.try_get("manual").unwrap_or(0);
        results.insert(
            match_id.clone(),
            JcResultDto {
                match_id,
                match_date: r.try_get("match_date").ok().flatten(),
                home: r.try_get("home_score")?,
                away: r.try_get("away_score")?,
                half_home: r.try_get::<Option<i64>, _>("half_home").ok().flatten(),
                half_away: r.try_get::<Option<i64>, _>("half_away").ok().flatten(),
                status: r.try_get("status")?,
                manual: manual_int != 0,
                source: r.try_get("source_name").ok().flatten(),
            },
        );
    }

    let cloud_connected = get_setting(pool, SETTING_CLOUD_COOKIE).await?.is_some()
        || get_setting(pool, SETTING_CLOUD_DEVICE_TOKEN).await?.is_some();

    Ok(JcLedgerDto {
        plans,
        results,
        cloud_connected,
    })
}

pub async fn jc_save_plan(pool: &SqlitePool, mut plan: Value) -> AppResult<Value> {
    let id = plan
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .ok_or_else(|| AppError::Config("方案缺少有效编号".to_string()))?;
    let plan_time = plan
        .get("time")
        .and_then(|v| v.as_i64())
        .unwrap_or_else(now_millis);
    if let Some(obj) = plan.as_object_mut() {
        obj.insert("time".to_string(), json!(plan_time));
    }

    // Try saving via Cloud live verification first if connected; fallback to local SQLite + import queue
    let mut synced = 0_i64;
    if let Ok(cloud_resp) = cloud_request_inner(
        pool,
        "/football-plans/import",
        Method::POST,
        Some(json!({ "plans": [plan.clone()] })),
        true,
    )
    .await
    {
        if cloud_resp.get("imported").is_some() {
            synced = 1;
        }
    }

    sqlx::query(
        r#"
        INSERT INTO football_plans (id, plan_json, plan_time, synced, deleted, updated_at)
        VALUES (?, ?, ?, ?, 0, ?)
        ON CONFLICT(id) DO UPDATE SET
            plan_json = excluded.plan_json,
            synced = excluded.synced,
            deleted = 0,
            updated_at = excluded.updated_at
        "#,
    )
    .bind(&id)
    .bind(serde_json::to_string(&plan)?)
    .bind(plan_time)
    .bind(synced)
    .bind(now_millis())
    .execute(pool)
    .await?;

    Ok(plan)
}

#[derive(Debug, Deserialize)]
pub struct ConfirmTicketInput {
    pub id: String,
    pub prices: Vec<f64>,
    pub multiple: i64,
}

pub async fn jc_confirm_ticket(pool: &SqlitePool, input: ConfirmTicketInput) -> AppResult<Value> {
    let row = sqlx::query("SELECT plan_json FROM football_plans WHERE id = ? AND deleted = 0")
        .bind(&input.id)
        .fetch_optional(pool)
        .await?
        .ok_or_else(|| AppError::Config("未找到该足球方案".to_string()))?;

    let mut plan: Value = serde_json::from_str(&row.try_get::<String, _>("plan_json")?)?;
    let legs = plan
        .get("legs")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    if legs.len() != input.prices.len() || input.multiple < 1 {
        return Err(AppError::Config("票面 SP 数量或倍数不合法".to_string()));
    }

    let mut ticket_legs = Vec::with_capacity(legs.len());
    for (idx, mut leg) in legs.into_iter().enumerate() {
        let sp = input.prices[idx];
        if !sp.is_finite() || sp < 1.0 {
            return Err(AppError::Config("票面 SP 须不小于 1.00".to_string()));
        }
        if let Some(obj) = leg.as_object_mut() {
            obj.insert("sp".to_string(), json!(sp));
        }
        ticket_legs.push(leg);
    }

    if let Some(obj) = plan.as_object_mut() {
        obj.insert(
            "ticket".to_string(),
            json!({
                "legs": ticket_legs,
                "multiple": input.multiple,
                "confirmedAt": now_millis(),
            }),
        );
    }

    sqlx::query("UPDATE football_plans SET plan_json = ?, updated_at = ? WHERE id = ?")
        .bind(serde_json::to_string(&plan)?)
        .bind(now_millis())
        .bind(&input.id)
        .execute(pool)
        .await?;

    let _ = cloud_request_inner(
        pool,
        &format!("/football-plans/{}/ticket", input.id),
        Method::POST,
        Some(json!({ "prices": input.prices, "multiple": input.multiple })),
        true,
    )
    .await;

    Ok(plan)
}

pub async fn jc_delete_plan(pool: &SqlitePool, id: String) -> AppResult<bool> {
    let res = sqlx::query(
        "UPDATE football_plans SET deleted = 1, synced = 0, updated_at = ? WHERE id = ? AND deleted = 0",
    )
    .bind(now_millis())
    .bind(&id)
    .execute(pool)
    .await?;

    if cloud_request_inner(
        pool,
        &format!("/football-plans/{id}"),
        Method::DELETE,
        Some(json!({})),
        true,
    )
    .await
    .is_ok()
    {
        let _ = sqlx::query("UPDATE football_plans SET synced = 1 WHERE id = ?")
            .bind(&id)
            .execute(pool)
            .await;
    }

    Ok(res.rows_affected() > 0)
}

fn parse_score_pair(raw: &str) -> Option<(i64, i64)> {
    let cleaned = raw.trim().replace('：', ":").replace('-', ":");
    let mut parts = cleaned.split(':');
    let h = parts.next()?.trim().parse::<i64>().ok()?;
    let a = parts.next()?.trim().parse::<i64>().ok()?;
    if parts.next().is_some() || !(0..=30).contains(&h) || !(0..=30).contains(&a) {
        return None;
    }
    Some((h, a))
}

pub async fn jc_sync_results(pool: &SqlitePool, dates: Vec<String>) -> AppResult<usize> {
    let client = direct_client(15)?;
    let mut unique_dates: Vec<String> = dates
        .into_iter()
        .filter(|d| d.len() == 10 && d.starts_with("20"))
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();
    unique_dates.sort();
    unique_dates.reverse();
    unique_dates.truncate(10);

    let mut updated = 0usize;
    for date in &unique_dates {
        let Ok(resp) = client
            .get(SPORTTERY_RESULT_API)
            .query(&[
                ("matchBeginDate", date.as_str()),
                ("matchEndDate", date.as_str()),
                ("leagueId", ""),
                ("pageSize", "100"),
                ("pageNo", "1"),
                ("isFix", "0"),
                ("matchPage", "1"),
                ("pcOrWap", "1"),
            ])
            .header(REFERER, "https://www.sporttery.cn/")
            .send()
            .await
        else {
            continue;
        };

        let Ok(val) = resp.json::<Value>().await else {
            continue;
        };
        let Some(rows) = val.pointer("/value/matchResult").and_then(|v| v.as_array()) else {
            continue;
        };

        for row in rows {
            let match_id = match row.get("matchId") {
                Some(Value::Number(n)) => n.to_string(),
                Some(Value::String(s)) => s.trim().to_string(),
                _ => String::new(),
            };
            if match_id.is_empty() {
                continue;
            }
            let full_str = row.get("sectionsNo999").and_then(|v| v.as_str()).unwrap_or("");
            let half_str = row.get("sectionsNo1").and_then(|v| v.as_str()).unwrap_or("");
            let Some((home, away)) = parse_score_pair(full_str) else {
                continue;
            };
            let half = parse_score_pair(half_str);

            let res = sqlx::query(
                r#"
                INSERT INTO football_results (match_id, match_date, home_score, away_score, half_home, half_away, status, manual, source_name, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, 'final', 0, '中国竞彩网官方', ?)
                ON CONFLICT(match_id) DO UPDATE SET
                    home_score = CASE WHEN football_results.manual = 1 THEN football_results.home_score ELSE excluded.home_score END,
                    away_score = CASE WHEN football_results.manual = 1 THEN football_results.away_score ELSE excluded.away_score END,
                    half_home = CASE WHEN football_results.manual = 1 THEN football_results.half_home ELSE excluded.half_home END,
                    half_away = CASE WHEN football_results.manual = 1 THEN football_results.half_away ELSE excluded.half_away END,
                    updated_at = excluded.updated_at
                "#,
            )
            .bind(&match_id)
            .bind(Some(date.clone()))
            .bind(home)
            .bind(away)
            .bind(half.map(|p| p.0))
            .bind(half.map(|p| p.1))
            .bind(now_millis())
            .execute(pool)
            .await?;
            updated += res.rows_affected() as usize;
        }
    }

    let _ = cloud_request_inner(pool, "/football-results/sync", Method::POST, Some(json!({})), true).await;
    Ok(updated)
}

#[derive(Debug, Deserialize)]
pub struct ManualResultInput {
    pub match_id: String,
    pub full_score: String,
    pub half_score: Option<String>,
}

pub async fn jc_save_manual_result(pool: &SqlitePool, input: ManualResultInput) -> AppResult<JcResultDto> {
    let (home, away) = parse_score_pair(&input.full_score)
        .ok_or_else(|| AppError::Config("全场比分格式无效，请如 2:1 填写".to_string()))?;
    let half = match input.half_score.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => Some(
            parse_score_pair(raw)
                .ok_or_else(|| AppError::Config("半场比分格式无效，请如 1:0 填写".to_string()))?,
        ),
        None => None,
    };

    sqlx::query(
        r#"
        INSERT INTO football_results (match_id, match_date, home_score, away_score, half_home, half_away, status, manual, source_name, updated_at)
        VALUES (?, NULL, ?, ?, ?, ?, 'final', 1, '手动录入', ?)
        ON CONFLICT(match_id) DO UPDATE SET
            home_score = excluded.home_score,
            away_score = excluded.away_score,
            half_home = excluded.half_home,
            half_away = excluded.half_away,
            status = 'final',
            manual = 1,
            source_name = '手动录入',
            updated_at = excluded.updated_at
        "#,
    )
    .bind(&input.match_id)
    .bind(home)
    .bind(away)
    .bind(half.map(|p| p.0))
    .bind(half.map(|p| p.1))
    .bind(now_millis())
    .execute(pool)
    .await?;

    let _ = cloud_request_inner(
        pool,
        "/football-results/manual",
        Method::POST,
        Some(json!({
            "matchId": input.match_id,
            "score": format!("{home}:{away}"),
            "half": half.map(|(h, a)| format!("{h}:{a}")).unwrap_or_default(),
        })),
        true,
    )
    .await;

    Ok(JcResultDto {
        match_id: input.match_id,
        match_date: None,
        home,
        away,
        half_home: half.map(|p| p.0),
        half_away: half.map(|p| p.1),
        status: "final".to_string(),
        manual: true,
        source: Some("手动录入".to_string()),
    })
}

// ============================================================================
// 3. Cloudflare D1 Cloud Auth, Bidirectional Sync & AI 3-Tier Bridge
// ============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudStatusDto {
    pub base_url: String,
    pub connected: bool,
    pub has_device_token: bool,
    pub last_sync_at: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudSyncResultDto {
    pub happy8_bets_total: usize,
    pub happy8_draws_total: usize,
    pub football_plans_total: usize,
    pub synced_at: String,
    pub message: String,
}

pub async fn cloud_get_status(pool: &SqlitePool) -> AppResult<CloudStatusDto> {
    let base_url = get_setting(pool, SETTING_CLOUD_URL)
        .await?
        .unwrap_or_else(|| DEFAULT_CLOUD_URL.to_string());
    let has_cookie = get_setting(pool, SETTING_CLOUD_COOKIE).await?.is_some();
    let has_device_token = get_setting(pool, SETTING_CLOUD_DEVICE_TOKEN).await?.is_some();
    let last_sync_at = get_setting(pool, SETTING_CLOUD_LAST_SYNC).await?;
    let connected = has_cookie || has_device_token;

    let message = if connected {
        if has_device_token {
            "已连接云端 D1 数据库（长期设备凭证已绑定，支持自动续期与双向同步）".to_string()
        } else {
            "已连接云端会话（可同步快乐8、竞彩足球与 AI 预测）".to_string()
        }
    } else {
        "尚未绑定云端账本；当前所有功能均可在本地 SQLite 独立运行".to_string()
    };

    Ok(CloudStatusDto {
        base_url,
        connected,
        has_device_token,
        last_sync_at,
        message,
    })
}

async fn exchange_token_for_cookie(base_url: &str, token: &str) -> AppResult<String> {
    let client = no_redirect_client(15)?;
    let resp = client
        .post(format!("{base_url}/activate"))
        .header(ORIGIN, base_url)
        .header(CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(format!("token={token}"))
        .send()
        .await?;

    if let Some(cookie) = extract_pocket_cookie(resp.headers()) {
        return Ok(cookie);
    }
    let status = resp.status().as_u16();
    if status == 410 {
        return Err(AppError::Config("该一次性启用链接已使用或已过期，请在原网页生成新的启用链接".to_string()));
    }
    Err(AppError::Config(format!("云端令牌验证未通过（HTTP {status}）")))
}

async fn exchange_password_for_cookie(base_url: &str, password: &str) -> AppResult<String> {
    let client = no_redirect_client(15)?;
    let resp = client
        .post(format!("{base_url}/login"))
        .header(ORIGIN, base_url)
        .header(CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(format!("password={}", percent_encode(password)))
        .send()
        .await?;

    if let Some(cookie) = extract_pocket_cookie(resp.headers()) {
        return Ok(cookie);
    }
    let status = resp.status().as_u16();
    if status == 405 {
        return Err(AppError::Config(
            "你的云端已关闭密码登录（仅限启用链接），请在原网页生成一次性启用链接后粘贴连接".to_string(),
        ));
    }
    Err(AppError::Config(format!("访问密码验证未通过（HTTP {status}）")))
}

async fn mint_device_token(base_url: &str, cookie: &str) -> Option<String> {
    let client = direct_client(12).ok()?;
    let resp = client
        .post(format!("{base_url}/cloud-device-issue"))
        .header(ORIGIN, base_url)
        .header(COOKIE, cookie)
        .send()
        .await
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let val = resp.json::<Value>().await.ok()?;
    val.get("token")
        .and_then(|v| v.as_str())
        .filter(|s| s.len() == 64)
        .map(|s| s.to_string())
}

#[derive(Debug, Deserialize)]
pub struct CloudConnectInput {
    pub base_url: String,
    pub credential: String,
}

pub async fn cloud_connect(pool: &SqlitePool, input: CloudConnectInput) -> AppResult<CloudStatusDto> {
    let (base_url, secret, is_hex_token) = parse_credential_input(&input.base_url, &input.credential)?;
    let cookie = if is_hex_token {
        exchange_token_for_cookie(&base_url, &secret).await?
    } else {
        exchange_password_for_cookie(&base_url, &secret).await?
    };

    set_setting(pool, SETTING_CLOUD_URL, &base_url).await?;
    set_setting(pool, SETTING_CLOUD_COOKIE, &cookie).await?;

    // Mint a dedicated 5-year device token so future sessions auto-heal seamlessly
    if let Some(device_token) = mint_device_token(&base_url, &cookie).await {
        set_setting(pool, SETTING_CLOUD_DEVICE_TOKEN, &device_token).await?;
    } else if is_hex_token {
        // Might already be a valid device token
        set_setting(pool, SETTING_CLOUD_DEVICE_TOKEN, &secret).await?;
    }

    let _ = cloud_sync_all(pool).await;
    cloud_get_status(pool).await
}

pub async fn cloud_disconnect(pool: &SqlitePool) -> AppResult<CloudStatusDto> {
    delete_setting(pool, SETTING_CLOUD_COOKIE).await?;
    delete_setting(pool, SETTING_CLOUD_DEVICE_TOKEN).await?;
    cloud_get_status(pool).await
}

async fn ensure_cloud_cookie(pool: &SqlitePool, base_url: &str, force_refresh: bool) -> AppResult<String> {
    if !force_refresh {
        if let Some(cookie) = get_setting(pool, SETTING_CLOUD_COOKIE).await? {
            return Ok(cookie);
        }
    }
    if let Some(device_token) = get_setting(pool, SETTING_CLOUD_DEVICE_TOKEN).await? {
        let cookie = exchange_token_for_cookie(base_url, &device_token).await?;
        set_setting(pool, SETTING_CLOUD_COOKIE, &cookie).await?;
        return Ok(cookie);
    }
    Err(AppError::Config("尚未连接云端数据库，请先在「设置」绑定启用链接".to_string()))
}

async fn fetch_csrf_token(client: &Client, base_url: &str, cookie: &str) -> AppResult<String> {
    let resp = client
        .get(format!("{base_url}/ai-status"))
        .header(COOKIE, cookie)
        .header(ACCEPT, "application/json")
        .send()
        .await?;
    if resp.status().as_u16() == 401 || resp.status().as_u16() == 303 {
        return Err(AppError::Http("401".to_string()));
    }
    let val = resp.json::<Value>().await?;
    val.get("token")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .ok_or_else(|| AppError::BadResponse("云端未返回有效操作令牌".to_string()))
}

pub async fn cloud_request_inner(
    pool: &SqlitePool,
    path: &str,
    method: Method,
    body: Option<Value>,
    needs_csrf: bool,
) -> AppResult<Value> {
    let base_url = get_setting(pool, SETTING_CLOUD_URL)
        .await?
        .unwrap_or_else(|| DEFAULT_CLOUD_URL.to_string());
    let client = no_redirect_client(60)?;

    for attempt in 0..2 {
        let cookie = ensure_cloud_cookie(pool, &base_url, attempt > 0).await?;
        let csrf = if needs_csrf || method != Method::GET {
            match fetch_csrf_token(&client, &base_url, &cookie).await {
                Ok(t) => Some(t),
                Err(_) if attempt == 0 => continue,
                Err(e) => return Err(e),
            }
        } else {
            None
        };

        let clean_path = if path.starts_with('/') {
            path.to_string()
        } else {
            format!("/{path}")
        };
        let mut req = client
            .request(method.clone(), format!("{base_url}{clean_path}"))
            .header(ORIGIN, &base_url)
            .header(COOKIE, &cookie)
            .header(ACCEPT, "application/json");

        if let Some(token) = csrf {
            req = req.header("X-App-Token", token);
        }
        if let Some(ref payload) = body {
            req = req
                .header(CONTENT_TYPE, "application/json")
                .body(serde_json::to_string(payload)?);
        }

        let resp = req.send().await?;
        let status = resp.status();
        if (status.as_u16() == 401 || status.as_u16() == 303) && attempt == 0 {
            continue;
        }
        let text = resp.text().await?;
        let parsed: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({ "error": text }));
        if !status.is_success() {
            let msg = parsed
                .get("error")
                .and_then(|v| v.as_str())
                .unwrap_or("云端请求未完成")
                .to_string();
            return Err(AppError::Other(msg));
        }
        return Ok(parsed);
    }

    Err(AppError::Config("云端会话已过期，请前往「设置」重新验证云端连接".to_string()))
}

#[derive(Debug, Deserialize)]
pub struct CloudProxyInput {
    pub path: String,
    pub method: Option<String>,
    pub body: Option<Value>,
}

pub async fn cloud_proxy(pool: &SqlitePool, input: CloudProxyInput) -> AppResult<Value> {
    let m = match input.method.as_deref().unwrap_or("GET").to_uppercase().as_str() {
        "POST" => Method::POST,
        "DELETE" => Method::DELETE,
        _ => Method::GET,
    };
    let needs_csrf = m != Method::GET;
    cloud_request_inner(pool, &input.path, m, input.body, needs_csrf).await
}

pub async fn cloud_sync_all(pool: &SqlitePool) -> AppResult<CloudSyncResultDto> {
    // 1. Sync Happy 8 local unsynced bets/deletions + manual draws -> Cloud D1, then pull all back
    let unsynced_rows = sqlx::query(
        "SELECT id, issue, draft, rows_json, bet_time, deleted FROM happy8_bets WHERE synced = 0 LIMIT 200",
    )
    .fetch_all(pool)
    .await?;

    let mut upserts = Vec::new();
    let mut deleted_ids = Vec::new();
    for r in &unsynced_rows {
        let id: String = r.try_get("id")?;
        let del: i64 = r.try_get("deleted").unwrap_or(0);
        if del != 0 {
            deleted_ids.push(id);
        } else {
            let rows_str: String = r.try_get("rows_json")?;
            let rows: Vec<Vec<i64>> = serde_json::from_str(&rows_str).unwrap_or_default();
            let draft: i64 = r.try_get("draft").unwrap_or(0);
            upserts.push(json!({
                "id": id,
                "issue": r.try_get::<Option<String>, _>("issue")?,
                "draft": draft != 0,
                "rows": rows,
                "time": r.try_get::<i64, _>("bet_time")?,
            }));
        }
    }

    let happy_cloud = if !upserts.is_empty() || !deleted_ids.is_empty() {
        cloud_request_inner(
            pool,
            "/happy8-records",
            Method::POST,
            Some(json!({ "upserts": upserts, "deletedIds": deleted_ids, "draws": {} })),
            true,
        )
        .await?
    } else {
        cloud_request_inner(pool, "/happy8-records", Method::GET, None, false).await?
    };

    // Mark pushed Happy 8 rows synced
    for r in &unsynced_rows {
        let id: String = r.try_get("id")?;
        let _ = sqlx::query("UPDATE happy8_bets SET synced = 1 WHERE id = ?")
            .bind(&id)
            .execute(pool)
            .await;
    }

    // Merge remote Happy 8 bets into local SQLite
    let now_ms = now_millis();
    if let Some(remote_bets) = happy_cloud.get("bets").and_then(|v| v.as_array()) {
        for b in remote_bets {
            let Some(id) = b.get("id").and_then(|v| v.as_str()) else {
                continue;
            };
            let issue = b.get("issue").and_then(|v| v.as_str()).map(|s| s.to_string());
            let draft = b.get("draft").and_then(|v| v.as_bool()).unwrap_or(false);
            let time = b.get("time").and_then(|v| v.as_i64()).unwrap_or(now_ms);
            let Some(rows_val) = b.get("rows") else {
                continue;
            };
            sqlx::query(
                r#"
                INSERT INTO happy8_bets (id, issue, draft, rows_json, bet_time, synced, deleted, updated_at)
                VALUES (?, ?, ?, ?, ?, 1, 0, ?)
                ON CONFLICT(id) DO UPDATE SET
                    issue = excluded.issue,
                    draft = excluded.draft,
                    rows_json = excluded.rows_json,
                    synced = 1,
                    updated_at = excluded.updated_at
                WHERE happy8_bets.deleted = 0
                "#,
            )
            .bind(id)
            .bind(issue)
            .bind(if draft { 1_i64 } else { 0_i64 })
            .bind(serde_json::to_string(rows_val)?)
            .bind(time)
            .bind(now_ms)
            .execute(pool)
            .await?;
        }
    }

    // Merge remote Happy 8 draws into local SQLite
    if let Some(remote_draws) = happy_cloud.get("draws").and_then(|v| v.as_object()) {
        let mut parsed_draws = Vec::new();
        for (issue, d) in remote_draws {
            let Some(arr) = d.get("numbers").and_then(|v| v.as_array()) else {
                continue;
            };
            let mut nums: Vec<i64> = arr.iter().filter_map(|v| v.as_i64()).collect();
            nums.sort_unstable();
            if !validate_kl8_twenty(&nums) {
                continue;
            }
            let top = d.get("top").and_then(|v| v.as_f64());
            let mut awards = BTreeMap::new();
            if let Some(aw_obj) = d.get("awards").and_then(|v| v.as_object()) {
                for (k, val) in aw_obj {
                    if let Some(amt) = val.as_f64() {
                        awards.insert(k.clone(), amt);
                    }
                }
            }
            parsed_draws.push(Kl8DrawDto {
                issue: issue.clone(),
                date: d
                    .get("date")
                    .and_then(|v| v.as_str())
                    .unwrap_or("云端同步")
                    .to_string(),
                numbers: nums,
                top,
                awards,
                awards_confirmed: d.get("awardsConfirmed").and_then(|v| v.as_bool()).unwrap_or(false),
                manual: d.get("manual").and_then(|v| v.as_bool()).unwrap_or(false),
                source: Some("云端D1".to_string()),
            });
        }
        if !parsed_draws.is_empty() {
            let _ = upsert_kl8_draws(pool, &parsed_draws).await;
        }
    }

    // 2. Sync Football plans bidirectionally
    let unsynced_plans = sqlx::query(
        "SELECT id, plan_json, deleted FROM football_plans WHERE synced = 0 LIMIT 200",
    )
    .fetch_all(pool)
    .await?;

    let mut plans_to_import = Vec::new();
    for r in &unsynced_plans {
        let id: String = r.try_get("id")?;
        let del: i64 = r.try_get("deleted").unwrap_or(0);
        if del != 0 {
            let _ = cloud_request_inner(
                pool,
                &format!("/football-plans/{id}"),
                Method::DELETE,
                Some(json!({})),
                true,
            )
            .await;
            let _ = sqlx::query("UPDATE football_plans SET synced = 1 WHERE id = ?")
                .bind(&id)
                .execute(pool)
                .await;
        } else {
            let s: String = r.try_get("plan_json")?;
            if let Ok(val) = serde_json::from_str::<Value>(&s) {
                plans_to_import.push(val);
            }
        }
    }

    if !plans_to_import.is_empty() {
        if cloud_request_inner(
            pool,
            "/football-plans/import",
            Method::POST,
            Some(json!({ "plans": plans_to_import })),
            true,
        )
        .await
        .is_ok()
        {
            for r in &unsynced_plans {
                let id: String = r.try_get("id")?;
                let _ = sqlx::query("UPDATE football_plans SET synced = 1 WHERE id = ?")
                    .bind(&id)
                    .execute(pool)
                    .await;
            }
        }
    }

    let football_cloud = cloud_request_inner(pool, "/football-plans", Method::GET, None, false).await?;
    if let Some(remote_plans) = football_cloud.get("plans").and_then(|v| v.as_array()) {
        for p in remote_plans {
            let Some(id) = p.get("id").and_then(|v| v.as_str()) else {
                continue;
            };
            let plan_time = p.get("time").and_then(|v| v.as_i64()).unwrap_or(now_ms);
            sqlx::query(
                r#"
                INSERT INTO football_plans (id, plan_json, plan_time, synced, deleted, updated_at)
                VALUES (?, ?, ?, 1, 0, ?)
                ON CONFLICT(id) DO UPDATE SET
                    plan_json = excluded.plan_json,
                    synced = 1,
                    updated_at = excluded.updated_at
                WHERE football_plans.deleted = 0
                "#,
            )
            .bind(id)
            .bind(serde_json::to_string(p)?)
            .bind(plan_time)
            .bind(now_ms)
            .execute(pool)
            .await?;

            // Also extract settled match results from remote plan settlement reviews!
            if let Some(reviews) = p.pointer("/settlement/reviews").and_then(|v| v.as_array()) {
                for rev in reviews {
                    if let (Some(mid), Some(res_obj)) = (
                        rev.get("matchId"),
                        rev.get("result").and_then(|v| v.as_object()),
                    ) {
                        let mid_str = mid
                            .as_str()
                            .map(|s| s.to_string())
                            .or_else(|| mid.as_i64().map(|n| n.to_string()))
                            .unwrap_or_default();
                        let home = res_obj.get("home").and_then(|v| v.as_i64());
                        let away = res_obj.get("away").and_then(|v| v.as_i64());
                        if let (false, Some(h), Some(a)) = (mid_str.is_empty(), home, away) {
                            let hh = res_obj.get("halfHome").and_then(|v| v.as_i64());
                            let ha = res_obj.get("halfAway").and_then(|v| v.as_i64());
                            let _ = sqlx::query(
                                r#"
                                INSERT INTO football_results (match_id, match_date, home_score, away_score, half_home, half_away, status, manual, source_name, updated_at)
                                VALUES (?, NULL, ?, ?, ?, ?, 'final', 0, '云端同步', ?)
                                ON CONFLICT(match_id) DO NOTHING
                                "#,
                            )
                            .bind(&mid_str)
                            .bind(h)
                            .bind(a)
                            .bind(hh)
                            .bind(ha)
                            .bind(now_ms)
                            .execute(pool)
                            .await;
                        }
                    }
                }
            }
        }
    }

    let synced_at = now_beijing_iso();
    set_setting(pool, SETTING_CLOUD_LAST_SYNC, &synced_at).await?;

    let kl8_ledger = kl8_get_ledger(pool).await?;
    let jc_ledger = jc_get_ledger(pool).await?;

    Ok(CloudSyncResultDto {
        happy8_bets_total: kl8_ledger.bets.len(),
        happy8_draws_total: kl8_ledger.draws.len(),
        football_plans_total: jc_ledger.plans.len(),
        synced_at: synced_at.clone(),
        message: format!(
            "云端双向同步完成：快乐8记录 {} 笔、足球方案 {} 个",
            kl8_ledger.bets.len(),
            jc_ledger.plans.len()
        ),
    })
}

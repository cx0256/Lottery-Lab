//! Lightweight daily scheduler driving draw sync in the background.
//!
//! We don't need a full cron library here — a single tokio task that
//! sleeps until the next scheduled run (plus the initial sync on app
//! startup) is enough for our "once a day" cadence.

use std::time::Duration;

use log::{info, warn};
use sqlx::SqlitePool;
use tauri::{AppHandle, Emitter};
use tokio::time;

use crate::pocket_hub;
use crate::sync::{SyncService, DEFAULT_LOOKBACK};

const DAILY_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
/// 自动刷新只需最近若干期，避免每次启动都拉取全量历史拖慢开奖更新。
const KL8_REFRESH_LIMIT: usize = 30;
const KL8_SYNC_TIMEOUT: Duration = Duration::from_secs(30);
pub const KL8_DRAWS_UPDATED_EVENT: &str = "kl8-draws-updated";
pub const SYNC_COMPLETED_EVENT: &str = "sync-completed";

pub fn spawn_background_sync(app: &AppHandle, pool: SqlitePool) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // First attempt right after startup; swallow the result so a
        // failure doesn't kill the scheduler.
        info!(target: "scheduler", "initial sync kicking off");
        run_round(&app, &pool).await;

        loop {
            time::sleep(DAILY_INTERVAL).await;
            info!(target: "scheduler", "periodic sync tick");
            match time::timeout(Duration::from_secs(180), run_round(&app, &pool)).await {
                Ok(_) => {}
                Err(_) => {
                    warn!(target: "scheduler", "periodic sync timed out");
                }
            }
        }
    });
}

async fn run_round(app: &AppHandle, pool: &SqlitePool) {
    // 快乐8直接决定账本里的中奖状态，先单独同步并在完成后通知前端刷新，
    // 不再排在双色球/大乐透后面等待它们的网络超时。
    sync_kl8_draws(app, pool).await;
    let service = SyncService::new(pool.clone());
    let _ = service.sync_all(DEFAULT_LOOKBACK).await;
    let _ = app.emit(SYNC_COMPLETED_EVENT, ());
}

async fn sync_kl8_draws(app: &AppHandle, pool: &SqlitePool) {
    match time::timeout(
        KL8_SYNC_TIMEOUT,
        pocket_hub::kl8_sync_draws_inner(pool, KL8_REFRESH_LIMIT),
    )
    .await
    {
        Ok(Ok(count)) => {
            info!(target: "scheduler", "kl8 draw sync finished, upserted={count}");
            let _ = app.emit(KL8_DRAWS_UPDATED_EVENT, count);
        }
        Ok(Err(err)) => warn!(target: "scheduler", "kl8 draw sync failed: {err}"),
        Err(_) => warn!(target: "scheduler", "kl8 draw sync timed out"),
    }
}

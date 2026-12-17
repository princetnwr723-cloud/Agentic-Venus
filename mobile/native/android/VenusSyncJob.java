package com.agenticvenus.app;

import android.app.job.JobParameters;
import android.app.job.JobService;

/**
 * Backup heartbeat (a persisted system job, about every 15 minutes). If a phone maker's "battery cleaner" removed our alarms, this
 * brings them back: it re-reads the schedule from the server and arms the alarms again. A routine that is already overdue is armed
 * for "now", so it still runs (a little late) instead of never.
 */
public class VenusSyncJob extends JobService {
    @Override
    public boolean onStartJob(final JobParameters params) {
        final android.content.Context app = getApplicationContext();
        new Thread(() -> {
            boolean retry = false;
            try {
                VenusCore.syncPlan(app);
            } catch (Throwable e) {
                retry = true; // no network yet: the system runs the job again with back-off
            } finally {
                jobFinished(params, retry);
            }
        }, "venus-job").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) { return true; }
}

package dev.satya.secondbrain;

import android.app.job.JobParameters;
import android.app.job.JobService;
import android.os.PersistableBundle;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class AutomationJobService extends JobService {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    @Override
    public boolean onStartJob(JobParameters params) {
        if (params == null) return false;
        PersistableBundle extras = params.getExtras();
        String autoId = extras != null ? extras.getString(AutomationReceiver.EXTRA_AUTOMATION_ID) : null;
        if (autoId == null || autoId.trim().isEmpty()) {
            return false;
        }
        executor.execute(() -> {
            boolean needsReschedule = false;
            try {
                needsReschedule = AutomationReceiver.executeAutomation(getApplicationContext(), autoId, false);
            } finally {
                jobFinished(params, needsReschedule);
            }
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }

    @Override
    public void onDestroy() {
        executor.shutdown();
        super.onDestroy();
    }
}

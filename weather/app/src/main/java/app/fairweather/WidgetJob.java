package app.fairweather;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONException;
import org.json.JSONObject;

/** Downloads a fresh forecast for the widgets as soon as there is a network. */
public class WidgetJob extends JobService {
    private static final int ID = 1;
    static final long FRESH = 50 * 60_000L;

    static void ifStale(Context c) {
        WidgetStore store = new WidgetStore(c);
        if (store.place() == null) return;
        long age = System.currentTimeMillis() - store.fetchedAt();
        if (store.forecast() != null && age >= 0 && age < FRESH) return;
        JobScheduler jobs = c.getSystemService(JobScheduler.class);
        if (jobs.getPendingJob(ID) != null) return;
        jobs.schedule(new JobInfo.Builder(ID, new ComponentName(c, WidgetJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setBackoffCriteria(10 * 60_000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .build());
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            boolean retry = false;
            WidgetStore store = new WidgetStore(this);
            JSONObject place = store.place();
            if (place != null) {
                try {
                    String wx = download(place);
                    new JSONObject(wx).getJSONObject("daily");
                    store.setForecast(place, wx);
                    WeatherWidget.drawAll(this);
                    // The city was changed in the app while this one was downloading.
                    retry = store.place() != null && store.forecast() == null;
                } catch (IOException | JSONException e) {
                    retry = true;
                }
            }
            jobFinished(params, retry);
        }).start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return true;
    }

    private static String download(JSONObject p) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL("https://api.open-meteo.com/v1/forecast?latitude=" + p.optDouble("lat") + "&longitude=" + p.optDouble("lon")
                + "&timezone=auto&forecast_days=10&hourly=temperature_2m,weather_code,is_day"
                + "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max").openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(15000);
        try {
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode());
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            try (InputStream in = c.getInputStream()) {
                for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
            }
            return out.toString("UTF-8");
        } finally {
            c.disconnect();
        }
    }
}

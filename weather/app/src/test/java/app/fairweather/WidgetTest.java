package app.fairweather;

import static org.junit.Assert.*;

import android.app.Application;
import android.app.job.JobScheduler;
import android.appwidget.AppWidgetManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.TextView;
import java.io.File;
import java.io.FileOutputStream;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;

/** Renders the real widget; pictures land in app/build/widget. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, qualifiers = "w411dp-h891dp-xhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
public class WidgetTest {
    private final Application app = RuntimeEnvironment.getApplication();
    private final WidgetStore store = new WidgetStore(app);
    private final JSONObject place = new JSONObject();

    static String forecast(int code) throws Exception {
        // The sample city's clock always reads 13:xx, whenever the test runs.
        long day = 86_400_000L, hour = 3_600_000L, now = System.currentTimeMillis(), offset = (13 - now / hour % 24) * hour, start = (now + offset) / day * day;
        int[] lo = {4, 2, -3, -6, 1, 7, 12, 15, 17, 14}, hi = {11, 8, 3, 0, 9, 16, 22, 27, 31, 26}, codes = {code, 3, 73, 75, 45, 61, 2, 0, 0, 95}, wet = {40, 10, 70, 90, 0, 65, 0, 0, 0, 60};
        SimpleDateFormat h = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm", Locale.ROOT), d = new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT);
        h.setTimeZone(TimeZone.getTimeZone("UTC"));
        d.setTimeZone(TimeZone.getTimeZone("UTC"));
        JSONArray ht = new JSONArray(), temp = new JSONArray(), hc = new JSONArray(), light = new JSONArray(), dt = new JSONArray();
        for (int i = 0; i < 240; i++) {
            ht.put(h.format(new Date(start + i * 3_600_000L)));
            temp.put(lo[i / 24] + (hi[i / 24] - lo[i / 24]) * (1 - Math.cos((i % 24 + 20) % 24 / 12.0 * Math.PI)) / 2);
            hc.put(codes[i / 24]);
            light.put(i % 24 >= 7 && i % 24 < 18 ? 1 : 0);
        }
        for (int i = 0; i < 10; i++) dt.put(d.format(new Date(start + i * day)));
        return new JSONObject().put("utc_offset_seconds", offset / 1000)
                .put("hourly", new JSONObject().put("time", ht).put("temperature_2m", temp).put("weather_code", hc).put("is_day", light))
                .put("daily", new JSONObject().put("time", dt).put("weather_code", new JSONArray(codes)).put("temperature_2m_min", new JSONArray(lo))
                        .put("temperature_2m_max", new JSONArray(hi)).put("precipitation_probability_max", new JSONArray(wet))).toString();
    }

    @Before
    public void setUp() throws Exception {
        place.put("name", "London").put("lat", 51.5).put("lon", -0.12).put("f", false);
    }

    private View show(int id, int w, int h, String file) throws Exception {
        View v = WeatherWidget.view(app, id, w, h).apply(app, new FrameLayout(app));
        v.measure(View.MeasureSpec.makeMeasureSpec(w * 2, View.MeasureSpec.EXACTLY), View.MeasureSpec.makeMeasureSpec(h * 2, View.MeasureSpec.EXACTLY));
        v.layout(0, 0, w * 2, h * 2);
        Bitmap b = Bitmap.createBitmap(w * 2, h * 2, Bitmap.Config.ARGB_8888);
        v.draw(new Canvas(b));
        new File("build/widget").mkdirs();
        try (FileOutputStream out = new FileOutputStream("build/widget/" + file + ".png")) {
            b.compress(Bitmap.CompressFormat.PNG, 100, out);
        }
        return v;
    }

    @Test
    public void drawsBothViewsAtEverySize() throws Exception {
        store.setPlace(place.toString());
        store.setForecast(place, forecast(2));
        store.setHourly(2, true);
        for (int[] s : new int[][] {{360, 220}, {360, 380}, {250, 180}, {180, 110}}) {
            show(1, s[0], s[1], "daily-" + s[0] + "x" + s[1]);
            show(2, s[0], s[1], "hourly-" + s[0] + "x" + s[1]);
        }
        String spoken = show(1, 360, 380, "daily-360x380").findViewById(R.id.art).getContentDescription().toString();
        assertTrue(spoken, spoken.startsWith("Today, partly cloudy, 4° to 11°."));
    }

    @Test
    public void tappingHourlySwitchesOnlyThatWidget() throws Exception {
        int id = Shadows.shadowOf(AppWidgetManager.getInstance(app)).createWidget(WeatherWidget.class, R.layout.widget);
        store.setPlace(place.toString());
        store.setForecast(place, forecast(61));
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
        show(id, 360, 220, "rain").findViewById(R.id.hourly).performClick();
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
        assertTrue(store.hourly(id));
        assertFalse(store.hourly(id + 1));
        assertTrue(show(id, 360, 220, "rain-hourly").findViewById(R.id.art).getContentDescription().toString().startsWith("Now, rain"));
        show(id, 360, 220, "rain-hourly").findViewById(R.id.daily).performClick();
        Shadows.shadowOf(android.os.Looper.getMainLooper()).idle();
        assertFalse(store.hourly(id));
    }

    @Test
    public void staysHonestWithoutAForecast() throws Exception {
        assertEquals("Tap to choose a city", ((TextView) show(1, 360, 220, "empty").findViewById(R.id.empty)).getText().toString());
        store.setPlace(place.toString());
        assertEquals(View.VISIBLE, show(1, 360, 220, "waiting").findViewById(R.id.empty).getVisibility());
        store.setForecast(place, forecast(0));
        assertEquals(View.GONE, show(1, 360, 220, "ready").findViewById(R.id.empty).getVisibility());
        // Another city must never show the previous city's weather.
        store.setPlace(new JSONObject(place.toString()).put("lat", 35.7).toString());
        assertNull(store.forecast());
    }

    @Test
    public void downloadsOnlyWhenStale() throws Exception {
        JobScheduler jobs = app.getSystemService(JobScheduler.class);
        new WeatherWidget().onUpdate(app, AppWidgetManager.getInstance(app), new int[0]);
        assertEquals(0, jobs.getAllPendingJobs().size());
        store.setPlace(place.toString());
        store.setForecast(place, forecast(0));
        WidgetJob.ifStale(app);
        assertEquals(0, jobs.getAllPendingJobs().size());
        store.setPlace(new JSONObject(place.toString()).put("lat", 35.7).toString());
        WidgetJob.ifStale(app);
        assertEquals(1, jobs.getAllPendingJobs().size());
    }

    @Test
    public void usesFahrenheitWhenTheAppDoes() throws Exception {
        store.setPlace(place.put("f", true).toString());
        store.setForecast(place, forecast(0));
        assertTrue(show(1, 360, 220, "f").findViewById(R.id.art).getContentDescription().toString().contains("39° to 52°"));
    }
}

package app.fairweather;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONObject;

/** Home screen widget: the daily gradient bars, or the next hours. Each widget remembers its own view. */
public class WeatherWidget extends AppWidgetProvider {
    static final String SHOW = "app.fairweather.SHOW";
    static final String HOURLY = "hourly";

    static void drawAll(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        for (int id : m.getAppWidgetIds(new ComponentName(c, WeatherWidget.class))) draw(c, m, id);
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) draw(c, m, id);
        WidgetJob.ifStale(c);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle options) {
        draw(c, m, id);
    }

    @Override
    public void onDeleted(Context c, int[] ids) {
        for (int id : ids) new WidgetStore(c).forget(id);
    }

    @Override
    public void onReceive(Context c, Intent i) {
        if (SHOW.equals(i.getAction())) {
            int id = i.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0);
            new WidgetStore(c).setHourly(id, i.getBooleanExtra(HOURLY, false));
            draw(c, AppWidgetManager.getInstance(c), id);
            WidgetJob.ifStale(c);
        } else {
            super.onReceive(c, i);
        }
    }

    private static void draw(Context c, AppWidgetManager m, int id) {
        Bundle o = m.getAppWidgetOptions(id);
        if (Build.VERSION.SDK_INT >= 31) {
            ArrayList<SizeF> sizes = o.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (sizes != null && !sizes.isEmpty()) {
                Map<SizeF, RemoteViews> views = new LinkedHashMap<>();
                for (SizeF s : sizes) if (views.size() < 4) views.put(s, view(c, id, s.getWidth(), s.getHeight()));
                m.updateAppWidget(id, new RemoteViews(views));
                return;
            }
        }
        int w = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH), W = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH);
        int h = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT), H = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
        if (w <= 0 || h <= 0) m.updateAppWidget(id, view(c, id, 320, 220));
        else m.updateAppWidget(id, new RemoteViews(view(c, id, Math.max(w, W), h), view(c, id, w, Math.max(h, H))));
    }

    static RemoteViews view(Context c, int id, float w, float h) {
        WidgetStore store = new WidgetStore(c);
        JSONObject place = store.place(), wx = store.forecast();
        boolean hourly = store.hourly(id);
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        WidgetArt art = new WidgetArt(c, w, h, wx, hourly, place != null && place.optBoolean("f"), System.currentTimeMillis());
        v.setImageViewBitmap(R.id.art, art.bitmap);
        v.setContentDescription(R.id.art, art.spoken);

        boolean ready = art.ok;
        v.setViewVisibility(R.id.header, ready ? View.VISIBLE : View.GONE);
        v.setViewVisibility(R.id.empty, ready ? View.GONE : View.VISIBLE);
        v.setTextViewText(R.id.empty, c.getString(place == null ? R.string.widget_pick : R.string.widget_wait));
        if (ready) {
            long hours = (System.currentTimeMillis() - store.fetchedAt()) / 3_600_000L;
            v.setTextViewText(R.id.title, place.optString("name") + "  " + art.now + (hours >= 3 ? "  (" + hours + "h old)" : ""));
        }
        segment(c, v, id, R.id.daily, false, !hourly);
        segment(c, v, id, R.id.hourly, true, hourly);
        v.setOnClickPendingIntent(R.id.root, PendingIntent.getActivity(c, 0,
                new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        return v;
    }

    private static void segment(Context c, RemoteViews v, int id, int button, boolean hourly, boolean on) {
        v.setInt(button, "setBackgroundResource", on ? R.drawable.widget_on : 0);
        v.setTextColor(button, on ? 0xFF14395F : 0xFFFFFFFF);
        v.setContentDescription(button, c.getString(hourly ? R.string.show_hourly : R.string.show_daily));
        Intent i = new Intent(c, WeatherWidget.class).setAction(SHOW).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id).putExtra(HOURLY, hourly);
        v.setOnClickPendingIntent(button, PendingIntent.getBroadcast(c, id * 2 + (hourly ? 1 : 0), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
    }
}

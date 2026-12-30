package app.fairweather;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONException;
import org.json.JSONObject;

/** What the widgets need to draw without the app being open: the place, the units and the last forecast. */
final class WidgetStore {
    private final SharedPreferences prefs;

    WidgetStore(Context c) {
        prefs = c.getSharedPreferences("widget", Context.MODE_PRIVATE);
    }

    /** Place as {name, lat, lon, f}, or null if none has been chosen in the app. */
    JSONObject place() {
        return parse(prefs.getString("place", null));
    }

    /** Last forecast, but only if it belongs to the current place. */
    JSONObject forecast() {
        JSONObject p = place();
        return p != null && key(p).equals(prefs.getString("for", null)) ? parse(prefs.getString("wx", null)) : null;
    }

    long fetchedAt() {
        return prefs.getLong("at", 0);
    }

    void setPlace(String json) {
        prefs.edit().putString("place", json).apply();
    }

    void setForecast(JSONObject place, String wx) {
        prefs.edit().putString("wx", wx).putString("for", key(place)).putLong("at", System.currentTimeMillis()).apply();
    }

    boolean hourly(int id) {
        return prefs.getBoolean("hourly" + id, false);
    }

    void setHourly(int id, boolean on) {
        prefs.edit().putBoolean("hourly" + id, on).apply();
    }

    void forget(int id) {
        prefs.edit().remove("hourly" + id).apply();
    }

    static String key(JSONObject p) {
        return p.optDouble("lat") + "," + p.optDouble("lon");
    }

    private static JSONObject parse(String s) {
        try {
            return s == null || s.isEmpty() ? null : new JSONObject(s);
        } catch (JSONException e) {
            return null;
        }
    }
}

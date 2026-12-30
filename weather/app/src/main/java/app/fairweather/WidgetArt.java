package app.fairweather;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.text.format.DateFormat;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Paints the widget. All positions are in dp; the canvas is scaled once. */
final class WidgetArt {
    static final float HEADER = 48;
    final Bitmap bitmap;
    boolean ok;
    String now = "", spoken = "";

    private final Canvas g;
    private final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float w, h;
    private final boolean f;
    private static final Typeface MEDIUM = Typeface.create("sans-serif-medium", Typeface.NORMAL);

    WidgetArt(Context c, float w, float h, JSONObject wx, boolean hourly, boolean f, long time) {
        this.w = w = Math.max(w, 100);
        this.h = h = Math.max(h, 60);
        this.f = f;
        // Launchers reject oversized bitmaps, so very large widgets are drawn slightly softer.
        float s = (float) Math.min(c.getResources().getDisplayMetrics().density, Math.sqrt(1_200_000 / (w * h)));
        bitmap = Bitmap.createBitmap(Math.round(w * s), Math.round(h * s), Bitmap.Config.ARGB_8888);
        g = new Canvas(bitmap);
        g.scale(s, s);
        try {
            if (wx != null) {
                // The API gives wall-clock times for the city; handle them all as UTC.
                Date local = new Date(time + wx.getLong("utc_offset_seconds") * 1000);
                JSONObject H = wx.getJSONObject("hourly"), D = wx.getJSONObject("daily");
                int hour = find(H.getJSONArray("time"), utc("yyyy-MM-dd'T'HH:00").format(local));
                int day = find(D.getJSONArray("time"), utc("yyyy-MM-dd").format(local));
                if (hour >= 0 && day >= 0) {
                    double t = H.getJSONArray("temperature_2m").getDouble(hour);
                    now = deg(t);
                    sky(H.getJSONArray("weather_code").optInt(hour), H.getJSONArray("is_day").optInt(hour, 1) == 1);
                    if (hourly) hours(c, H, hour);
                    else days(D, day, t);
                    ok = true;
                }
            }
        } catch (JSONException e) {
            ok = false;
        }
        if (!ok) sky(0, true);
    }

    /* ---------- the two views ---------- */
    private void days(JSONObject D, int from, double current) throws JSONException {
        JSONArray lo = D.getJSONArray("temperature_2m_min"), hi = D.getJSONArray("temperature_2m_max"), code = D.getJSONArray("weather_code"), time = D.getJSONArray("time");
        JSONArray wet = D.optJSONArray("precipitation_probability_max");
        float top = HEADER, space = h - top - 8;
        int n = Math.min((int) Math.max(1, space / 26), lo.length() - from);
        while (n > 1 && (lo.isNull(from + n - 1) || hi.isNull(from + n - 1))) n--;
        double min = 1e9, max = -1e9;
        for (int i = from; i < from + n; i++) {
            min = Math.min(min, lo.getDouble(i));
            max = Math.max(max, hi.getDouble(i));
        }
        double span = Math.max(1, max - min);
        boolean chance = w >= 290, icons = w >= 230;
        float row = Math.min(space / n, 46), icon = 68, left = chance ? 158 : icons ? 122 : 90, right = w - 52, bar = right - left;
        StringBuilder say = new StringBuilder();
        for (int i = 0; i < n; i++) {
            int d = from + i;
            double a = lo.getDouble(d), b = hi.getDouble(d);
            float y = top + row * (i + .5f);
            if (i > 0) {
                p.setColor(0x26FFFFFF);
                g.drawRect(14, y - row / 2 - .4f, w - 14, y - row / 2 + .4f, p);
            }
            String name = i == 0 ? "Today" : name(time.getString(d));
            text(name, 14, y, 14, Paint.Align.LEFT, 0xFFFFFFFF);
            if (icons) icon(code.optInt(d), true, icon + 6, y, 24);
            if (chance && wet != null && wet.optInt(d) >= 10) text(wet.optInt(d) + "%", 122, y, 12, Paint.Align.RIGHT, 0xFFA6DEFC);
            text(deg(a), left - 8, y, 14, Paint.Align.RIGHT, 0xFFCADCEF);
            text(deg(b), w - 14, y, 14, Paint.Align.RIGHT, 0xFFFFFFFF);

            p.setColor(0x66000C20);
            g.drawRoundRect(left, y - 3.5f, right, y + 3.5f, 3.5f, 3.5f, p);
            float x1 = left + (float) ((a - min) / span) * bar, x2 = Math.max(x1 + 7, left + (float) ((b - min) / span) * bar);
            p.setColor(Color.WHITE); // a shader is drawn at the paint's own opacity
            p.setShader(ramp(x1, x2, a, b));
            g.drawRoundRect(x1, y - 3.5f, x2, y + 3.5f, 3.5f, 3.5f, p);
            p.setShader(null);
            if (i == 0) {
                float x = left + (float) Math.max(0, Math.min(1, (current - min) / span)) * bar;
                dot(x, y, 5.5f);
            }
            say.append(name).append(", ").append(words(code.optInt(d))).append(", ").append(deg(a)).append(" to ").append(deg(b)).append(". ");
        }
        spoken = say.toString();
    }

    private void hours(Context c, JSONObject H, int from) throws JSONException {
        JSONArray temp = H.getJSONArray("temperature_2m"), code = H.getJSONArray("weather_code"), light = H.getJSONArray("is_day"), time = H.getJSONArray("time");
        // Tall widgets carry on in a second strip instead of stretching the curve.
        int strips = h - HEADER >= 236 ? 2 : 1, across = Math.max(3, Math.min(12, (int) ((w - 12) / 50)));
        int n = Math.min(across * strips, temp.length() - from);
        while (n > 1 && temp.isNull(from + n - 1)) n--;
        double min = 1e9, max = -1e9;
        for (int i = from; i < from + n; i++) {
            min = Math.min(min, temp.getDouble(i));
            max = Math.max(max, temp.getDouble(i));
        }
        float space = (h - HEADER) / strips;
        StringBuilder say = new StringBuilder();
        for (int s = 0; s * across < n; s++) strip(c, H, from, s * across, Math.min(n, (s + 1) * across), across, HEADER + s * space, space, min, max, say);
        spoken = say.toString();
    }

    private void strip(Context c, JSONObject H, int now, int first, int end, int across, float y0, float space, double min, double max, StringBuilder say) throws JSONException {
        JSONArray temp = H.getJSONArray("temperature_2m"), code = H.getJSONArray("weather_code"), light = H.getJSONArray("is_day"), time = H.getJSONArray("time");
        int from = now + first, n = end - first;
        float step = (w - 12) / across;
        boolean curve = space >= 118;
        float yTime = y0 + (space < 60 ? 4 : 8), yIcon = y0 + (curve ? 32 : space * .44f), top = y0 + 72, bottom = y0 + space - 18;
        float[] x = new float[n], y = new float[n];
        for (int i = 0; i < n; i++) {
            x[i] = 6 + step * (i + .5f);
            y[i] = bottom - (float) ((temp.getDouble(from + i) - min) / Math.max(3, max - min)) * (bottom - top);
        }
        if (curve && n > 1) {
            Path line = new Path();
            line.moveTo(x[0], y[0]);
            for (int i = 1; i < n; i++) {
                float m = (x[i - 1] + x[i]) / 2;
                line.cubicTo(m, y[i - 1], m, y[i], x[i], y[i]);
            }
            int[] cols = new int[n];
            float[] at = new float[n];
            for (int i = 0; i < n; i++) {
                cols[i] = heat(temp.getDouble(from + i));
                at[i] = i / (n - 1f);
            }
            p.setShader(new LinearGradient(x[0], 0, x[n - 1], 0, cols, at, Shader.TileMode.CLAMP));
            p.setStyle(Paint.Style.STROKE);
            p.setStrokeWidth(5);
            p.setStrokeCap(Paint.Cap.ROUND);
            g.drawPath(line, p);
            p.setStyle(Paint.Style.FILL);
            p.setShader(null);
            if (first == 0) dot(x[0], y[0], 5.5f);
        }
        SimpleDateFormat clock = utc(DateFormat.is24HourFormat(c) ? "HH" : "h a");
        for (int i = 0; i < n; i++) {
            int k = from + i;
            String when = k == now ? "Now" : hour(clock, time.getString(k)), t = deg(temp.getDouble(k));
            text(when, x[i], yTime, 12, Paint.Align.CENTER, 0xFFDCE9F7);
            icon(code.optInt(k), light.optInt(k, 1) == 1, x[i], yIcon, curve ? 26 : 22);
            text(t, x[i], curve ? y[i] - 15 : y0 + space - 14, 14, Paint.Align.CENTER, 0xFFFFFFFF);
            say.append(when).append(", ").append(words(code.optInt(k))).append(", ").append(t).append(". ");
        }
    }

    /* ---------- painting ---------- */
    private void sky(int code, boolean day) {
        char k = kind(code);
        int a, b;
        if (!day) {
            a = k == 's' || k == 'p' ? 0xFF0A1330 : 0xFF121A2A;
            b = k == 's' || k == 'p' ? 0xFF2A3C70 : 0xFF354358;
        } else if (k == 's' || k == 'p') {
            a = 0xFF174B87;
            b = 0xFF3F7DB8;
        } else if (k == 'r' || k == 't') {
            a = 0xFF25384C;
            b = 0xFF4A6379;
        } else {
            a = 0xFF354A60;
            b = 0xFF5B7288;
        }
        p.setShader(new LinearGradient(0, 0, 0, h, a, b, Shader.TileMode.CLAMP));
        g.drawRoundRect(0, 0, w, h, 24, 24, p);
        p.setShader(null);
    }

    private void text(String s, float x, float y, float size, Paint.Align align, int color) {
        p.setTypeface(MEDIUM);
        p.setTextSize(size);
        p.setTextAlign(align);
        p.setColor(color);
        g.drawText(s, x, y + size * .36f, p);
    }

    private void dot(float x, float y, float r) {
        p.setColor(0xFF17324F);
        g.drawCircle(x, y, r + 1.5f, p);
        p.setColor(Color.WHITE);
        g.drawCircle(x, y, r - .5f, p);
    }

    private void icon(int code, boolean day, float x, float y, float size) {
        g.save();
        g.translate(x - size / 2, y - size / 2);
        g.scale(size / 32, size / 32);
        char k = kind(code);
        if (k == 's') {
            orb(day, 16, 16, 1);
        } else if (k == 'p') {
            orb(day, 21, 10, .72f);
            cloud(4, 0xFFF4F8FD);
        } else if (k == 'c') {
            g.save();
            g.translate(9, 0);
            g.scale(.75f, .75f);
            cloud(-3, 0xFFA9BED3);
            g.restore();
            cloud(3, 0xFFF4F8FD);
        } else {
            cloud(-3, k == 't' ? 0xFFCBD7E4 : 0xFFF4F8FD);
            p.setStrokeWidth(2.4f);
            p.setStrokeCap(Paint.Cap.ROUND);
            if (k == 'f') {
                p.setColor(0xFFC5D5E5);
                g.drawLine(7, 24.5f, 25, 24.5f, p);
                g.drawLine(10, 29, 22, 29, p);
            } else if (k == 'r') {
                p.setColor(0xFF79CDFB);
                for (int i = 0; i < 3; i++) g.drawLine(11 + i * 6, 24, 9.5f + i * 6, 28.5f, p);
            } else if (k == 'w') {
                p.setColor(Color.WHITE);
                for (int i = 0; i < 5; i++) g.drawCircle(i < 3 ? 10 + i * 6 : 13 + (i - 3) * 6, i < 3 ? 25 : 29.5f, 1.4f, p);
            } else {
                Path b = new Path();
                b.moveTo(17, 18);
                b.lineTo(11.5f, 25.5f);
                b.lineTo(15.5f, 25.5f);
                b.lineTo(13.5f, 32);
                b.lineTo(21, 23.5f);
                b.lineTo(16.8f, 23.5f);
                b.lineTo(19, 18);
                b.close();
                p.setColor(0xFFFFD65C);
                g.drawPath(b, p);
            }
        }
        g.restore();
    }

    private void orb(boolean day, float x, float y, float s) {
        if (day) {
            p.setColor(0xFFFFD65C);
            g.drawCircle(x, y, 7.5f * s, p);
            p.setStrokeWidth(2.4f * s);
            p.setStrokeCap(Paint.Cap.ROUND);
            for (int i = 0; i < 8; i++) {
                double a = i * Math.PI / 4;
                float c = (float) Math.cos(a) * s, n = (float) Math.sin(a) * s;
                g.drawLine(x + c * 11, y + n * 11, x + c * 13, y + n * 13, p);
            }
        } else {
            Path m = new Path(), cut = new Path();
            m.addCircle(x, y, 9.5f * s, Path.Direction.CW);
            cut.addCircle(x + 5 * s, y - 4 * s, 8.5f * s, Path.Direction.CW);
            m.op(cut, Path.Op.DIFFERENCE);
            p.setColor(0xFFDFE6FF);
            g.drawPath(m, p);
        }
    }

    private void cloud(float dy, int color) {
        p.setColor(color);
        g.drawCircle(9, 18 + dy, 5, p);
        g.drawCircle(15.7f, 14.5f + dy, 7.4f, p);
        g.drawCircle(23, 18.6f + dy, 4.4f, p);
        g.drawRect(new RectF(9, 15 + dy, 23, 23 + dy), p);
    }

    /* ---------- same colour scale as heat() in app.js ---------- */
    private static final float[][] RAMP = {{-20, 126, 108, 240}, {-6, 84, 136, 240}, {4, 64, 180, 232}, {11, 74, 208, 184}, {17, 158, 214, 98},
            {23, 247, 208, 74}, {29, 251, 150, 66}, {35, 238, 86, 82}, {43, 190, 52, 124}};

    static int heat(double t) {
        t = Math.max(-20, Math.min(43, t));
        int i = 1;
        while (RAMP[i][0] < t) i++;
        float[] a = RAMP[i - 1], b = RAMP[i];
        double k = (t - a[0]) / (b[0] - a[0]);
        return Color.rgb((int) Math.round(a[1] + (b[1] - a[1]) * k), (int) Math.round(a[2] + (b[2] - a[2]) * k), (int) Math.round(a[3] + (b[3] - a[3]) * k));
    }

    private static Shader ramp(float x1, float x2, double a, double b) {
        int[] c = new int[6];
        for (int i = 0; i < 6; i++) c[i] = heat(a + (b - a) * i / 5);
        return new LinearGradient(x1, 0, x2, 0, c, null, Shader.TileMode.CLAMP);
    }

    /* ---------- small helpers ---------- */
    private String deg(double c) {
        return Math.round(f ? c * 9 / 5 + 32 : c) + "°";
    }

    /** s sun, p partly, c cloud, f fog, r rain, w snow, t storm */
    static char kind(int c) {
        if (c <= 1) return 's';
        if (c == 2) return 'p';
        if (c == 3) return 'c';
        if (c == 45 || c == 48) return 'f';
        if (c >= 95) return 't';
        return (c >= 71 && c <= 77) || c == 85 || c == 86 ? 'w' : 'r';
    }

    private static String words(int code) {
        switch (kind(code)) {
            case 's': return "clear";
            case 'p': return "partly cloudy";
            case 'c': return "overcast";
            case 'f': return "fog";
            case 't': return "thunderstorm";
            case 'w': return "snow";
            default: return "rain";
        }
    }

    private static SimpleDateFormat utc(String pattern) {
        // Digits must match the API's when searching, so only names follow the phone's language.
        SimpleDateFormat s = new SimpleDateFormat(pattern, pattern.startsWith("y") ? Locale.ROOT : Locale.getDefault());
        s.setTimeZone(TimeZone.getTimeZone("UTC"));
        return s;
    }

    private static String name(String date) {
        try {
            return utc("EEE").format(utc("yyyy-MM-dd").parse(date));
        } catch (java.text.ParseException e) {
            return "";
        }
    }

    private static String hour(SimpleDateFormat out, String time) {
        try {
            return out.format(utc("yyyy-MM-dd'T'HH:mm").parse(time));
        } catch (java.text.ParseException e) {
            return "";
        }
    }

    private static int find(JSONArray a, String s) {
        for (int i = 0; i < a.length(); i++) if (s.equals(a.optString(i))) return i;
        return -1;
    }
}

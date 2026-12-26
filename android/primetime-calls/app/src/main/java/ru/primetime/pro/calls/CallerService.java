package ru.primetime.pro.calls;

import android.annotation.SuppressLint;
import android.app.*;
import android.content.*;
import android.os.Build;
import android.telecom.Call;
import android.telecom.CallScreeningService;
import org.json.*;
import java.text.DateFormat;
import java.util.Date;
import java.util.UUID;

public final class CallerService extends CallScreeningService {
    static final int ID = 8421;
    static final String CHANNEL = "eldion-caller";
    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("caller-v1", MODE_PRIVATE);
    }

    static void clear(Context c) {
        prefs(c).edit().remove("scope").remove("until").remove("rows").remove("token").apply();
        c.getSystemService(NotificationManager.class).cancel(ID);
    }

    @Override public void onScreenCall(Call.Details call) {
        if (Build.VERSION.SDK_INT < 29) { respondToCall(call, new CallResponse.Builder().build()); return; }
        if (call.getCallDirection() != Call.Details.DIRECTION_INCOMING) return;
        // Always let Telecom continue immediately, including when storage is unavailable.
        respondToCall(call, new CallResponse.Builder().build());
        if (call.getHandle() == null || !"tel".equals(call.getHandle().getScheme())) return;
        String raw = call.getHandle().getSchemeSpecificPart();
        if (raw == null || !raw.matches("[+]?[0-9 ()-]+") || raw.startsWith("00")) return;
        String phone = CallLogPolicy.normalizeNumber(raw);
        if (phone.isEmpty()) return;
        try { show(phone); } catch (JSONException | RuntimeException ignored) {
            // Caller ID must never interfere with telephony.
        }
    }

    private PendingIntent action(String token, String phone, boolean book) {
        Intent i = new Intent(this, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
            .putExtra("callerToken",token).putExtra("callerNumber",phone).putExtra("callerBook",book);
        return PendingIntent.getActivity(this, book ? 301 : 302, i,
            PendingIntent.FLAG_CANCEL_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @SuppressLint("MissingPermission")
    private void show(String phone) throws JSONException {
        SharedPreferences p = prefs(this);
        long now = System.currentTimeMillis();
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (!p.getBoolean("enabled",false) || !manager.areNotificationsEnabled()) return;
        if (p.getLong("until",0) <= now) { clear(this); return; }
        JSONObject row = new JSONObject(p.getString("rows","{}")).optJSONObject(phone);
        String name = "Номер не найден в Eldion Pro", text = "+" + phone;
        if (row != null) {
            name = row.getString("name");
            if (!row.optString("tags").isEmpty()) name += " · " + row.getString("tags");
            JSONObject visit = row.optJSONObject("last");
            String prefix = "Последний визит · ";
            JSONArray next = row.getJSONArray("next");
            for (int i=0; i<next.length(); i++) {
                JSONObject v = next.getJSONObject(i);
                if (v.optLong("time") >= now) { visit=v; prefix="Запись · "; break; }
            }
            text = visit == null ? "" : prefix + DateFormat.getDateTimeInstance(
                DateFormat.SHORT,DateFormat.SHORT).format(new Date(visit.getLong("time")))
                + " · " + visit.getString("title");
            if (!row.optString("info").isEmpty()) text += (text.isEmpty() ? "" : "\n") + row.getString("info");
            if (text.isEmpty()) text = "Клиент Eldion Pro";
        }
        String token = UUID.randomUUID().toString();
        boolean keep = p.getBoolean("keep",true);
        long timeout = keep ? 600000L : 45000L;
        p.edit().putString("token",token).putLong("actionUntil",now+timeout).apply();
        manager.createNotificationChannel(new NotificationChannel(CHANNEL,"Определитель клиентов",
            NotificationManager.IMPORTANCE_HIGH));
        PendingIntent booking = action(token,phone,true);
        Notification.Builder b = new Notification.Builder(this,CHANNEL)
            .setSmallIcon(android.R.drawable.sym_call_incoming)
            .setVisibility(Notification.VISIBILITY_SECRET).setTimeoutAfter(timeout)
            .setContentTitle(name).setContentText(text).setStyle(new Notification.BigTextStyle().bigText(text))
            .addAction(new Notification.Action.Builder((android.graphics.drawable.Icon)null,"Новая запись",booking).build());
        if (row != null) {
            PendingIntent profile = action(token,phone,false);
            b.setContentIntent(profile).addAction(new Notification.Action.Builder(
                (android.graphics.drawable.Icon)null,"Карточка",profile).build());
        } else b.setContentIntent(booking);
        manager.notify(ID,b.build());
    }
}

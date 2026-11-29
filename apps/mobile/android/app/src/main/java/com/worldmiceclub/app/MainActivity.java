package com.worldmiceclub.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

/**
 * M-1 store app. The whole UI is apps/web (Capacitor WebView); this class only turns an Android share intent
 * ("Projeye ilet": text shared from WhatsApp / mail / browser) into the in-app deep link worldmiceclub://ilet?text=…, which
 * apps/web/src/lib/native/bootstrap.ts routes to /ilet (the same page as the PWA share target). Nothing is read from the
 * sharing app beyond the text the user chose to share.
 */
public class MainActivity extends BridgeActivity {

    static final int MAX_SHARED_CHARS = 20000;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        setIntent(shareToDeepLink(getIntent()));
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(shareToDeepLink(intent));
    }

    static Intent shareToDeepLink(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return intent;
        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) return intent;
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        CharSequence subject = intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT);
        Uri.Builder b = new Uri.Builder().scheme("worldmiceclub").authority("ilet");
        if (subject != null) b.appendQueryParameter("title", clip(subject));
        if (text != null) b.appendQueryParameter("text", clip(text));
        Intent view = new Intent(Intent.ACTION_VIEW, b.build());
        view.setPackage(intent.getPackage());
        return view;
    }

    private static String clip(CharSequence s) {
        String v = s.toString();
        return v.length() > MAX_SHARED_CHARS ? v.substring(0, MAX_SHARED_CHARS) : v;
    }
}

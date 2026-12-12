package cc.sillage.app;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    // « Partager » un GPX vers Sillage (12/12/2026). Un partage arrive avec l'action SEND et le fichier dans EXTRA_STREAM,
    // alors que Capacitor (plugin App : appUrlOpen, getLaunchUrl) ne transmet à la page que les intentions VIEW avec une adresse.
    // On réécrit donc le partage en « ouvrir ce fichier » avant de le passer à Capacitor : la page le reçoit par le même
    // chemin que « Ouvrir avec Sillage » (native.js, openGpx).
    @Override
    public void onCreate(Bundle savedInstanceState) {
        shareToView(getIntent());
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        shareToView(intent);
        super.onNewIntent(intent);
    }

    @SuppressWarnings("deprecation")
    private static void shareToView(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return;
        Uri uri = Build.VERSION.SDK_INT >= 33
            ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
            : (Uri) intent.getParcelableExtra(Intent.EXTRA_STREAM);
        if (uri == null) return;
        String type = intent.getType();
        intent.setAction(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, type);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }
}

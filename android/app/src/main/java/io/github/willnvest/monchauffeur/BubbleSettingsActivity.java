package io.github.willnvest.monchauffeur;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.widget.Toast;

/** Activation / désactivation de la bulle flottante (ouvert depuis l'application : monchauffeur://bulle). */
public class BubbleSettingsActivity extends Activity {
    private boolean askedOverlay = false;
    private boolean dialogShown = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (askedOverlay) {
            askedOverlay = false;
            if (BubbleService.canDraw(this)) enable();
            else { Toast.makeText(this, "Autorisation non accordée : la bulle reste désactivée", Toast.LENGTH_LONG).show(); finish(); }
            return;
        }
        if (dialogShown) return;
        dialogShown = true;
        boolean on = BubbleService.isEnabled(this) && BubbleService.canDraw(this);
        AlertDialog.Builder b = new AlertDialog.Builder(this).setTitle("Bulle flottante");
        if (on) {
            b.setMessage("La bulle Mon Chauffeur reste visible par-dessus vos autres applications. Touchez-la pour revenir à l'application, glissez-la sur la croix pour la masquer.")
             .setPositiveButton("Désactiver la bulle", (d, w) -> {
                 BubbleService.setEnabled(this, false);
                 stopService(new Intent(this, BubbleService.class));
                 Toast.makeText(this, "Bulle désactivée", Toast.LENGTH_SHORT).show();
                 finish();
             });
        } else {
            b.setMessage("Gardez Mon Chauffeur à portée de doigt : une bulle reste affichée par-dessus vos autres applications (GPS, musique…). Touchez-la pour revenir à vos courses.")
             .setPositiveButton("Activer la bulle", (d, w) -> {
                 if (BubbleService.canDraw(this)) enable();
                 else {
                     Toast.makeText(this, "Autorisez « Afficher par-dessus les autres applications » pour Mon Chauffeur", Toast.LENGTH_LONG).show();
                     askedOverlay = true;
                     dialogShown = false;
                     startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())));
                 }
             });
        }
        b.setNegativeButton("Fermer", (d, w) -> finish()).setOnCancelListener(d -> finish()).show();
    }

    private void enable() {
        BubbleService.setEnabled(this, true);
        BubbleService.startIfEnabled(this);
        Toast.makeText(this, "Bulle activée", Toast.LENGTH_SHORT).show();
        finish();
    }
}

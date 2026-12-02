package io.github.willnvest.monchauffeur;

import android.os.Bundle;

/** Ouvre l'application web Mon Chauffeur en plein écran et relance la bulle flottante si le chauffeur l'a activée. */
public class MainActivity extends com.google.androidbrowserhelper.trusted.LauncherActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        BubbleService.startIfEnabled(this);
    }
}

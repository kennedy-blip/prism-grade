package com.foliotide.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.foliotide.app.plugins.FolioReadPlugin;
import com.foliotide.app.plugins.FolioSharePlugin;

/**
 * FolioTide Capacitor bridge activity.
 * Registers the local FolioRead and FolioShare plugins.
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FolioReadPlugin.class);
        registerPlugin(FolioSharePlugin.class);
        super.onCreate(savedInstanceState);
    }
}

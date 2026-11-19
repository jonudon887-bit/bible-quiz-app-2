package com.nepalibiblequiz.pro

import android.os.Bundle
import com.getcapacitor.BridgeActivity

/**
 * Primary Capacitor Android entry activity.
 * @capacitor-community/admob automatically registers its native AdMobPlugin
 * during super.onCreate(savedInstanceState) via Capacitor plugin discovery after running:
 *   npm run build
 *   npx cap add android
 *   npx cap sync android
 */
class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
    }
}

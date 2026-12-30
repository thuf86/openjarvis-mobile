package ai.openjarvis.mobile;

import ai.openjarvis.mobile.llm.LocalAiPlugin;
import android.os.Bundle;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(LocalAiPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.INSPECTABLE);
        getBridge().addWebViewListener(
            new WebViewListener() {
                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    // Short on memory, Android may end the process that draws the
                    // page, which is likelier with a model loaded. Unhandled, it
                    // takes the app down; conversations are saved, so start over.
                    if (!isFinishing() && !isDestroyed()) recreate();
                    return true;
                }
            }
        );
    }
}

package app.fieldpulse.inspector;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(FieldPulseInferencePlugin.class);
        super.onCreate(savedInstanceState);
    }
}

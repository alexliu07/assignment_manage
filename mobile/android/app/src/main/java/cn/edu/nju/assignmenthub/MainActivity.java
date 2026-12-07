package cn.edu.nju.assignmenthub;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NjuNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}

-keepattributes *Annotation*,JavascriptInterface
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class dev.satya.secondbrain.AndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-dontwarn org.json.**
-keep class com.google.ai.edge.** { *; }
-keep class com.k2fsa.sherpa.onnx.** { *; }
-dontwarn org.apache.commons.compress.**

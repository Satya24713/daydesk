-keepattributes *Annotation*,JavascriptInterface
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class dev.satya.secondbrain.AndroidBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-dontwarn org.json.**

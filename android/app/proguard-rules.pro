-keepattributes *Annotation*,JavascriptInterface
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class dev.satya.secondbrain.** { *; }
-dontwarn org.json.**

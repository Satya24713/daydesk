package dev.satya.secondbrain;

import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

final class UnitCatalog {
    private UnitCatalog() { }

    static double convertedValue(double value, double sourceScale, double targetScale) throws Exception {
        if (sourceScale == targetScale) return value;
        if (!Double.isFinite(value) || !Double.isFinite(sourceScale) || !Double.isFinite(targetScale) || targetScale == 0.0) {
            throw new Exception("The converted measurement is too large.");
        }
        double result = java.math.BigDecimal.valueOf(value)
                .multiply(java.math.BigDecimal.valueOf(sourceScale))
                .divide(java.math.BigDecimal.valueOf(targetScale), new java.math.MathContext(12))
                .doubleValue();
        if (Double.isNaN(result) || Double.isInfinite(result)) throw new Exception("The converted measurement is too large.");
        return result;
    }

    static class UnitScale {
        final String dimension;
        final double scale;
        UnitScale(String dimension, double scale) {
            this.dimension = dimension;
            this.scale = scale;
        }
    }

    static class UnitConversion {
        final double sourceScale;
        final double targetScale;
        UnitConversion(double sourceScale, double targetScale) {
            this.sourceScale = sourceScale;
            this.targetScale = targetScale;
        }
        boolean isIdentity() { return sourceScale == targetScale; }
    }

    private static final Map<String, UnitScale> UNIT_SCALES = buildUnitScales();

    private static void registerUnitScale(Map<String, UnitScale> map, UnitScale scale, String... aliases) {
        for (String alias : aliases) {
            map.put(alias, scale);
        }
    }

    private static Map<String, UnitScale> buildUnitScales() {
        Map<String, UnitScale> map = new HashMap<>();
        registerUnitScale(map, new UnitScale("time", 1), "s", "sec", "secs", "second", "seconds");
        registerUnitScale(map, new UnitScale("time", 60), "min", "mins", "minute", "minutes");
        registerUnitScale(map, new UnitScale("time", 3600), "h", "hr", "hrs", "hour", "hours");
        registerUnitScale(map, new UnitScale("volume", 1), "ml", "milliliter", "milliliters", "millilitre", "millilitres");
        registerUnitScale(map, new UnitScale("volume", 1000), "l", "liter", "liters", "litre", "litres");
        registerUnitScale(map, new UnitScale("mass", 1), "mg", "milligram", "milligrams");
        registerUnitScale(map, new UnitScale("mass", 1000), "g", "gram", "grams");
        registerUnitScale(map, new UnitScale("mass", 1000000), "kg", "kilogram", "kilograms");
        registerUnitScale(map, new UnitScale("length", 1), "mm", "millimeter", "millimeters", "millimetre", "millimetres");
        registerUnitScale(map, new UnitScale("length", 10), "cm", "centimeter", "centimeters", "centimetre", "centimetres");
        registerUnitScale(map, new UnitScale("length", 1000), "m", "meter", "meters", "metre", "metres");
        registerUnitScale(map, new UnitScale("length", 1000000), "km", "kilometer", "kilometers", "kilometre", "kilometres");
        return map;
    }

    private static UnitScale unitScale(String value) {
        return UNIT_SCALES.get(value);
    }

    static UnitConversion unitConversion(String from, String to, String type) {
        String a = from.trim().toLowerCase(Locale.US), b = to.trim().toLowerCase(Locale.US);
        if ("duration".equals(type) || "time_interval".equals(type)) {
            if ("m".equals(a)) a = "min";
            if ("m".equals(b)) b = "min";
        }
        if (a.equals(b)) return new UnitConversion(1, 1);
        UnitScale source = unitScale(a), target = unitScale(b);
        if (source == null && target == null && type.matches("quantity|count|event|score")) return new UnitConversion(1, 1);
        return source != null && target != null && source.dimension.equals(target.dimension)
                ? new UnitConversion(source.scale, target.scale)
                : null;
    }

    static void validateIntervalUnit(String type, String unit) throws Exception {
        if ("time_interval".equals(type) && (unit == null || !unit.trim().toLowerCase(Locale.US).matches("m|min|mins|minute|minutes|h|hr|hrs|hour|hours|s|sec|secs|second|seconds"))) {
            throw new Exception("Time interval trackers need minutes, hours or seconds as their unit.");
        }
    }
}

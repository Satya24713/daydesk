package dev.satya.secondbrain;

import android.test.InstrumentationTestCase;

import java.util.Calendar;
import java.util.Set;
import java.util.TimeZone;

/** Deterministic clock fixtures for AlarmScheduler; no AlarmManager or DB mutations. */
@SuppressWarnings("deprecation")
public class AlarmSchedulerTest extends InstrumentationTestCase {
    private static long utcMillis(int year, int monthZeroBased, int day, int hour, int minute, int second) {
        Calendar cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        cal.clear();
        cal.set(year, monthZeroBased, day, hour, minute, second);
        return cal.getTimeInMillis();
    }

    public void testComputeNextOccurrenceSameDayFuture() {
        TimeZone utc = TimeZone.getTimeZone("UTC");
        // Wednesday, 2026-10-07 07:30:00 UTC
        long now = utcMillis(2026, Calendar.OCTOBER, 7, 7, 30, 0);
        long expected = utcMillis(2026, Calendar.OCTOBER, 7, 8, 0, 0);

        assertEquals(expected, AlarmScheduler.computeNextOccurrenceMillis("08:00", "[\"wed\"]", utc, now));
        assertEquals(expected, AlarmScheduler.computeNextOccurrenceMillis("08:00", "mon,wed,fri", utc, now));

        // Non-UTC timezone: 2026-10-07T02:00:00Z is 07:30 IST; 08:00 IST is 02:30Z
        TimeZone ist = TimeZone.getTimeZone("Asia/Kolkata");
        long istNow = utcMillis(2026, Calendar.OCTOBER, 7, 2, 0, 0);
        long istExpected = utcMillis(2026, Calendar.OCTOBER, 7, 2, 30, 0);
        assertEquals(istExpected, AlarmScheduler.computeNextOccurrenceMillis("08:00", "[\"wed\"]", ist, istNow));
    }

    public void testComputeNextOccurrenceMidnightRollover() {
        TimeZone utc = TimeZone.getTimeZone("UTC");
        // Wednesday, 2026-10-07 23:45:00 UTC
        long now = utcMillis(2026, Calendar.OCTOBER, 7, 23, 45, 0);

        // Daily 08:00 rolls past midnight into Thursday 2026-10-08 08:00:00 UTC
        long expectedTomorrow = utcMillis(2026, Calendar.OCTOBER, 8, 8, 0, 0);
        assertEquals(
                expectedTomorrow,
                AlarmScheduler.computeNextOccurrenceMillis(
                        "08:00",
                        "[\"sun\",\"mon\",\"tue\",\"wed\",\"thu\",\"fri\",\"sat\"]",
                        utc,
                        now
                )
        );

        // Exact current minute (within 1s guard) advances to next matching day
        long expectedTomorrowSameTime = utcMillis(2026, Calendar.OCTOBER, 8, 23, 45, 0);
        assertEquals(
                expectedTomorrowSameTime,
                AlarmScheduler.computeNextOccurrenceMillis("23:45", "wed,thu", utc, now)
        );

        // Single-day Wednesday schedule after time passed wraps 7 days ahead to next Wednesday
        long expectedNextWeek = utcMillis(2026, Calendar.OCTOBER, 14, 8, 0, 0);
        assertEquals(
                expectedNextWeek,
                AlarmScheduler.computeNextOccurrenceMillis("08:00", "[\"wed\"]", utc, now)
        );
    }

    public void testComputeNextOccurrenceMultiDayWeekdayMask() {
        TimeZone utc = TimeZone.getTimeZone("UTC");
        // Friday, 2026-10-09 18:00:00 UTC -> Mon-Fri 09:00 must skip weekend to Monday 2026-10-12 09:00:00 UTC
        long fridayEvening = utcMillis(2026, Calendar.OCTOBER, 9, 18, 0, 0);
        long mondayMorning = utcMillis(2026, Calendar.OCTOBER, 12, 9, 0, 0);
        assertEquals(
                mondayMorning,
                AlarmScheduler.computeNextOccurrenceMillis(
                        "09:00",
                        "[\"mon\",\"tue\",\"wed\",\"thu\",\"fri\"]",
                        utc,
                        fridayEvening
                )
        );

        // Invalid time or empty day mask returns -1L
        assertEquals(-1L, AlarmScheduler.computeNextOccurrenceMillis("25:00", "[\"mon\"]", utc, fridayEvening));
        assertEquals(-1L, AlarmScheduler.computeNextOccurrenceMillis(null, "[\"mon\"]", utc, fridayEvening));
        assertEquals(-1L, AlarmScheduler.computeNextOccurrenceMillis("09:00", "[]", utc, fridayEvening));
        assertEquals(-1L, AlarmScheduler.computeNextOccurrenceMillis("09:00", "", utc, fridayEvening));
    }

    public void testParseDaysOfWeekEmptyNullCommaWhitespaceCaseAndInvalid() {
        assertTrue(AlarmScheduler.parseDaysOfWeek(null).isEmpty());
        assertTrue(AlarmScheduler.parseDaysOfWeek("").isEmpty());
        assertTrue(AlarmScheduler.parseDaysOfWeek("   ").isEmpty());
        assertTrue(AlarmScheduler.parseDaysOfWeek("[]").isEmpty());

        Set<Integer> commaDays = AlarmScheduler.parseDaysOfWeek("mon,wed,fri");
        assertEquals(3, commaDays.size());
        assertTrue(commaDays.contains(Calendar.MONDAY));
        assertTrue(commaDays.contains(Calendar.WEDNESDAY));
        assertTrue(commaDays.contains(Calendar.FRIDAY));

        Set<Integer> messyComma = AlarmScheduler.parseDaysOfWeek("  MON , Tue ,  FRI , invalid , ");
        assertEquals(3, messyComma.size());
        assertTrue(messyComma.contains(Calendar.MONDAY));
        assertTrue(messyComma.contains(Calendar.TUESDAY));
        assertTrue(messyComma.contains(Calendar.FRIDAY));

        Set<Integer> jsonDays = AlarmScheduler.parseDaysOfWeek("[\" Sun \", \"THU\", \"funday\", \"\"]");
        assertEquals(2, jsonDays.size());
        assertTrue(jsonDays.contains(Calendar.SUNDAY));
        assertTrue(jsonDays.contains(Calendar.THURSDAY));

        assertTrue(AlarmScheduler.parseDaysOfWeek("funday, 123, xyz").isEmpty());
    }
}

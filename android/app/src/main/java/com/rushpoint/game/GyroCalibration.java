package com.rushpoint.game;

// Work in device axes so switching landscape orientation doesn't invalidate the bias.
final class GyroCalibration {
    enum Result { WAITING, MOVED, READY }

    private static final long SETTLE_NS = 400_000_000L;
    private static final long SAMPLE_NS = 1_500_000_000L;
    private static final float DEFAULT_DEAD_ZONE = 0.012f;
    private long start = -1, last = -1;
    private int count;
    private double meanX, meanY, sumSqX, sumSqY;
    private float biasX, biasY;
    private float thresholdX = DEFAULT_DEAD_ZONE, thresholdY = DEFAULT_DEAD_ZONE;

    Result sample(long time, float x, float y, float z) {
        if (start < 0) start = time;
        if (time - start < SETTLE_NS) return Result.WAITING;
        if (!Float.isFinite(x) || !Float.isFinite(y) || !Float.isFinite(z)
                || x*x + y*y + z*z > 0.05f * 0.05f
                || (last >= 0 && (time <= last || time - last > 100_000_000L))) {
            return Result.MOVED;
        }
        last = time;
        count++;
        double dx = x - meanX, dy = y - meanY;
        meanX += dx / count;
        meanY += dy / count;
        sumSqX += dx * (x - meanX);
        sumSqY += dy * (y - meanY);
        if (time - start < SETTLE_NS + SAMPLE_NS || count < 50) return Result.WAITING;
        double noiseX = Math.sqrt(sumSqX / count), noiseY = Math.sqrt(sumSqY / count);
        if (noiseX > 0.005 || noiseY > 0.005 || Math.hypot(meanX, meanY) > 0.025) {
            return Result.MOVED;
        }
        biasX = (float) meanX;
        biasY = (float) meanY;
        thresholdX = threshold(noiseX);
        thresholdY = threshold(noiseY);
        return Result.READY;
    }

    private static float threshold(double noise) {
        return (float) Math.min(DEFAULT_DEAD_ZONE, Math.max(0.0025, 3 * noise));
    }

    private static float correct(float rate, float bias, float threshold) {
        float value = rate - bias;
        return Float.isFinite(value) && Math.abs(value) >= threshold ? value : 0f;
    }

    float x(float rate) { return correct(rate, biasX, thresholdX); }
    float y(float rate) { return correct(rate, biasY, thresholdY); }
}

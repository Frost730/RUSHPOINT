package com.rushpoint.game;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static com.rushpoint.game.GyroCalibration.Result.*;

public class GyroCalibrationTest {
    private final GyroCalibration gyro = new GyroCalibration();
    private static final long STEP = 10_000_000L;

    @Test public void settlesThenCorrectsBothAxesAndPreservesSmallIntentionalMotion() {
        assertEquals(0f, gyro.x(0.008f), 0f);
        for (int i = 0; i < 190; i++) {
            assertEquals(WAITING, gyro.sample(i * STEP, i < 40 ? 2f : 0.014f, -0.008f, 0));
        }
        assertEquals(READY, gyro.sample(190 * STEP, 0.014f, -0.008f, 0));
        assertEquals(0f, gyro.x(0.015f), 0f);
        assertEquals(0f, gyro.y(-0.009f), 0f);
        assertEquals(-0.006f, gyro.x(0.008f), 0.00001f);
        assertEquals(0.006f, gyro.y(-0.002f), 0.00001f);
    }

    @Test public void rejectsMotionOnAnyAxisOrInterruptedSampling() {
        for (float[] reading : new float[][]{{.09f,0,0},{0,-1,0},{0,0,.1f},{Float.NaN,0,0}}) {
            GyroCalibration candidate = new GyroCalibration();
            candidate.sample(0, 0, 0, 0);
            assertEquals(MOVED, candidate.sample(45 * STEP, reading[0], reading[1], reading[2]));
        }
        gyro.sample(0, 0, 0, 0);
        gyro.sample(40 * STEP, 0, 0, 0);
        assertEquals(MOVED, gyro.sample(60 * STEP, 0, 0, 0));
    }

    @Test public void rejectsExcessiveNoiseAndSteadyRotation() {
        for (boolean noisy : new boolean[]{true, false}) {
            GyroCalibration candidate = new GyroCalibration();
            GyroCalibration.Result result = WAITING;
            for (int i = 0; i <= 190; i++) {
                float x = noisy ? (i % 2 == 0 ? .009f : -.009f) : .035f;
                result = candidate.sample(i * STEP, x, 0, 0);
            }
            assertEquals(MOVED, result);
        }
    }

    @Test public void noisySensorGetsAWiderDeadZone() {
        for (int i = 0; i <= 190; i++) gyro.sample(i * STEP, i % 2 == 0 ? .003f : -.003f, 0, 0);
        assertEquals(0f, gyro.x(.006f), 0f);
        assertEquals(.006f, gyro.y(.006f), 0.00001f);
    }
}

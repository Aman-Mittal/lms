/*
 * Copyright 2026 Aman Mittal
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package com.lms.fleet.command.domain;

import java.util.Locale;

import com.lms.shared.error.BusinessRuleViolationException;

/**
 * Container and wagon numbers as the quick add takes them.
 *
 * <p>A container number is ISO 6346: three letters of owner code, one of equipment category (U, J or Z),
 * six digits and a check digit calculated from the first ten characters. A wagon number is kept as typed, in
 * capitals, once it is plausible: railways number wagons by their own schemes.
 */
public final class ContainerNumber {

    private static final String LETTER_VALUES = "0123456789A_BCDEFGHIJK_LMNOPQRSTU_VWXYZ";

    private ContainerNumber() {
    }

    /** Upper case, with spaces and hyphens removed: how the number is stored and compared. */
    public static String normalise(String raw) {
        return raw == null ? "" : raw.strip().toUpperCase(Locale.ROOT).replaceAll("[\\s-]", "");
    }

    /** The ISO 6346 check digit for the first ten characters, or -1 when they are not an owner code and serial. */
    public static int checkDigit(String firstTen) {
        if (firstTen == null || !firstTen.matches("[A-Z]{3}[UJZ][0-9]{6}")) {
            return -1;
        }
        int sum = 0;
        for (int i = 0; i < 10; i++) {
            int value = LETTER_VALUES.indexOf(firstTen.charAt(i));
            sum += value << i;
        }
        return sum % 11 % 10;
    }

    /** The normalised number, or {@code container-number-invalid} when its shape or check digit is wrong. */
    public static String requireContainer(String raw) {
        String number = normalise(raw);
        if (!number.matches("[A-Z]{3}[UJZ][0-9]{7}")) {
            throw new BusinessRuleViolationException("container-number-invalid",
                    "A container number is three owner letters, U, J or Z, six digits and a check digit, for example CSQU3054383");
        }
        int expected = checkDigit(number.substring(0, 10));
        if (expected != number.charAt(10) - '0') {
            throw new BusinessRuleViolationException("container-number-invalid",
                    "The check digit of " + number + " should be " + expected);
        }
        return number;
    }

    /** The normalised wagon number, or {@code wagon-number-invalid} when it is not four to twenty letters and digits. */
    public static String requireWagon(String raw) {
        String number = normalise(raw);
        if (!number.matches("[A-Z0-9]{4,20}")) {
            throw new BusinessRuleViolationException("wagon-number-invalid",
                    "A wagon number is four to twenty letters and digits");
        }
        return number;
    }
}

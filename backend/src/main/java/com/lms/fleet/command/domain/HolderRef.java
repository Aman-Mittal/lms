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

import java.util.UUID;

/** Who holds an item, or is about to: a kind and the id of a record of that kind. */
public record HolderRef(HolderKind kind, UUID id) {

    public HolderRef {
        if (kind == null || id == null) {
            throw new IllegalArgumentException("A holder needs a kind and an id");
        }
    }
}

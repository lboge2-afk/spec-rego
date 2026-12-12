// L054-types: is_array, is_boolean, is_null, is_number, is_object, is_set, is_string, type_name (DESIGN.md
// "Leaves"). Each is_* asks one question about its operand's type; with an output term it binds true or false
// (and of a miss binds false — the question itself always answers). type_name is the type's OPA name.

import { defineBuiltin } from '../core/registry.js';
import { typeName, isNumber, isString, isBoolean, isArray, isObject, isSet } from '../core/value.js';

defineBuiltin('is_array', { fn: (vals) => isArray(vals[0]) });
defineBuiltin('is_boolean', { fn: (vals) => isBoolean(vals[0]) });
defineBuiltin('is_null', { fn: (vals) => vals[0] === null });
defineBuiltin('is_number', { fn: (vals) => isNumber(vals[0]) });
defineBuiltin('is_object', { fn: (vals) => isObject(vals[0]) });
defineBuiltin('is_set', { fn: (vals) => isSet(vals[0]) });
defineBuiltin('is_string', { fn: (vals) => isString(vals[0]) });
defineBuiltin('type_name', { fn: (vals) => typeName(vals[0]) });

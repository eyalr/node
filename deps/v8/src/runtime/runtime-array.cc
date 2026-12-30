// Copyright 2014 the V8 project authors. All rights reserved.
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "src/api/api-arguments-inl.h"
#include "src/execution/arguments-inl.h"
#include "src/execution/isolate-inl.h"
#include "src/execution/protectors-inl.h"
#include "src/heap/factory.h"
#include "src/objects/allocation-site-inl.h"
#include "src/objects/elements.h"
#include "src/objects/js-array-inl.h"
#include "src/objects/object-conversions-inl.h"

#if V8_HOST_ARCH_X64 && V8_TARGET_ARCH_X64 && \
    (defined(__GNUC__) || defined(__clang__)) && !defined(_MSC_VER)
#define V8_HAS_INDEX_POWERSORT 1
#include "src/codegen/cpu-features.h"
#include "src/debug/debug.h"
#include "src/interpreter/bytecode-array-iterator.h"
#include "src/objects/field-index-inl.h"
#include "src/objects/js-function-inl.h"
#include "src/objects/string-inl.h"
#include "src/runtime/index-powersort.h"
#endif

namespace v8 {
namespace internal {

#ifdef V8_HAS_INDEX_POWERSORT
namespace {

// Only recognize the complete body (a, b) => a.field - b.field. Checking
// bytecodes rather than source excludes shadowed variables and extra work.
// Cold, instrumented and more complicated comparators use ordinary sort.
bool FindSortField(Isolate* isolate, Tagged<Object> compare, Tagged<Map> map,
                   FieldIndex* field, DisallowGarbageCollection& no_gc) {
  using interpreter::Bytecode;
  using interpreter::Register;
  if (!IsJSFunction(compare) || isolate->debug()->is_active() ||
      !isolate->is_javascript_execution_allowed() ||
      map->instance_type() != JS_OBJECT_TYPE || map->is_dictionary_map() ||
      map->is_deprecated() || map->is_access_check_needed() ||
      map->has_named_interceptor()) return false;
  auto shared = Cast<JSFunction>(compare)->shared();
  if ((shared->kind() != FunctionKind::kArrowFunction &&
       shared->kind() != FunctionKind::kNormalFunction) ||
      !shared->HasBytecodeArray()) return false;
  auto code = shared->GetBytecodeArray(isolate);
  interpreter::BytecodeArrayIterator it(handle(code, isolate), 0, no_gc);
  auto loads_argument = [&](int index) {
    return !it.done() && it.current_bytecode() == Bytecode::kGetNamedProperty &&
           it.GetRegisterOperand(0) == Register::FromParameterIndex(index);
  };
  if (!loads_argument(1)) return false;
  auto name = it.GetConstantAtIndex(it.GetConstantPoolIndexOperand(1));
  it.Advance();
  if (it.done() || it.current_bytecode() != Bytecode::kStar0) return false;
  it.Advance();
  if (!loads_argument(2) ||
      name != it.GetConstantAtIndex(it.GetConstantPoolIndexOperand(1))) {
    return false;
  }
  it.Advance();
  if (it.done() || it.current_bytecode() != Bytecode::kSub ||
      it.GetRegisterOperand(0) != Register(0)) return false;
  it.Advance();
  if (it.done() || it.current_bytecode() != Bytecode::kReturn) return false;
  it.Advance();
  if (!it.done()) return false;

  auto descriptors = map->instance_descriptors();
  for (InternalIndex index : map->IterateOwnDescriptors()) {
    if (descriptors->GetKey(index) != name) continue;
    PropertyDetails details = descriptors->GetDetails(index);
    if (details.kind() != PropertyKind::kData ||
        details.location() != PropertyLocation::kField ||
        details.representation().IsDouble()) return false;
    *field = FieldIndex::ForDetails(map, details);
    return true;
  }
  return false;
}

bool TrySortByKey(Isolate* isolate, Tagged<FixedArray> work, uint32_t n,
                  Tagged<Object> compare) {
  // At most ten bytes per element including merge space, capped at 40 MiB.
  if (n < 1024 || n > (1u << 22) || n > work->ulength().value() ||
      !CpuFeatures::IsSupported(AVX2)) return false;
  DisallowGarbageCollection no_gc;
  auto read = [&](uint32_t i) { return work->get(i); };
  auto write = [&](uint32_t i, Tagged<Object> v) { work->set(i, v); };
  if (IsUndefined(compare)) {
    if (!IsSeqOneByteString(read(0))) return false;
    auto string_at = [&](uint32_t i) {
      auto s = Cast<SeqOneByteString>(read(i));
      return std::string_view(reinterpret_cast<const char*>(s->GetChars(no_gc)),
                              s->length());
    };
    auto key_at = [&](uint32_t i, uint32_t* key) {
      if (!IsSeqOneByteString(read(i))) return false;
      *key = index_powersort::Prefix(string_at(i));
      return true;
    };
    if (!index_powersort::HasDistinctPrefixes(n, key_at)) return false;
    auto refine = [&](uint64_t* records, uint32_t count) {
      return index_powersort::ResolveTies(records, count, string_at);
    };
    return index_powersort::TrySort(n, key_at, refine, read, write);
  }

  if (!IsJSObject(read(0))) return false;
  auto map = Cast<JSObject>(read(0))->map();
  FieldIndex field;
  if (!FindSortField(isolate, compare, map, &field, no_gc)) return false;
  auto key_at = [&](uint32_t i, uint32_t* key) {
    auto value = read(i);
    if (!IsJSObject(value) || Cast<JSObject>(value)->map() != map) return false;
    auto property = Cast<JSObject>(value)->RawFastPropertyAt(field);
    if (!IsSmi(property)) return false;
    *key = static_cast<uint32_t>(Smi::ToInt(property)) ^ 0x80000000u;
    return true;
  };
  auto exact = [](uint64_t*, uint32_t) { return true; };
  return index_powersort::TrySort(n, key_at, exact, read, write);
}

}  // namespace
#endif

RUNTIME_FUNCTION(Runtime_TrySortByKey) {
  HandleScope scope(isolate);
  DCHECK_EQ(3, args.length());
#ifdef V8_HAS_INDEX_POWERSORT
  if (TrySortByKey(isolate, Cast<FixedArray>(args[0]), args.smi_value_at(1),
                   args[2])) return ReadOnlyRoots(isolate).true_value();
#endif
  return ReadOnlyRoots(isolate).false_value();
}

RUNTIME_FUNCTION(Runtime_TransitionElementsKind) {
  HandleScope scope(isolate);
  DCHECK_EQ(2, args.length());
  DirectHandle<JSObject> object = args.at<JSObject>(0);
  DirectHandle<Map> to_map = args.at<Map>(1);
  ElementsKind to_kind = to_map->elements_kind();
  ElementsAccessor::ForKind(to_kind)->TransitionElementsKind(isolate, object,
                                                             to_map);
  return *object;
}

RUNTIME_FUNCTION(Runtime_TransitionElementsKindWithKind) {
  HandleScope scope(isolate);
  DCHECK_EQ(2, args.length());
  DirectHandle<JSObject> object = args.at<JSObject>(0);
  ElementsKind to_kind = static_cast<ElementsKind>(args.smi_value_at(1));
  JSObject::TransitionElementsKind(isolate, object, to_kind);
  return *object;
}

RUNTIME_FUNCTION(Runtime_NewArray) {
  HandleScope scope(isolate);
  DCHECK_LE(3, args.length());
  int const argc = args.length() - 3;
  // argv points to the arguments constructed by the JavaScript call.
  JavaScriptArguments argv(argc, args.address_of_arg_at(0));
  DirectHandle<JSFunction> constructor = args.at<JSFunction>(argc);
  DirectHandle<JSReceiver> new_target = args.at<JSReceiver>(argc + 1);
  DirectHandle<HeapObject> type_info = args.at<HeapObject>(argc + 2);
  MaybeDirectHandle<AllocationSite> site =
      IsAllocationSite(*type_info) ? Cast<AllocationSite>(type_info)
                                   : MaybeDirectHandle<AllocationSite>();

  Factory* factory = isolate->factory();

  // If called through new, new.target can be:
  // - a subclass of constructor,
  // - a proxy wrapper around constructor, or
  // - the constructor itself.
  // If called through Reflect.construct, it's guaranteed to be a constructor by
  // REFLECT_CONSTRUCT_PREPARE.
  DCHECK(IsConstructor(*new_target));

  bool holey = false;
  bool can_use_type_feedback = !site.is_null();
  bool can_inline_array_constructor = true;

  // For arity 1, the constructor call  is treated as `Array(length)` if it is a
  // number, and `Array(single_element_value)` otherwise. For the length call,
  // check various bounds.
  if (argv.length() == 1) {
    // Keep in sync with: `ArrayConstructInitializeElements`.
    DirectHandle<Object> arg0 = argv.at<Object>(0);
    if (IsNumber(*arg0)) {
      uint32_t length;
      if (!Object::ToArrayLength(*arg0, &length)) {
        // The array is a dictionary in this case.
        can_use_type_feedback = false;
      } else if (JSArray::SetLengthWouldNormalize(isolate->heap(), length)) {
        // The array is a dictionary in this case.
        can_use_type_feedback = false;
      } else if (length != 0) {
        holey = true;
        if (length >= JSArray::kInitialMaxFastElementArray) {
          can_inline_array_constructor = false;
        }
      }
    } else {
      // TODO(jgruber): There's no fundamental reason to disable speculation
      // here. Currently, we have to do so to avoid deopt loops when the
      // constructor is sometimes called with a single Number, sometimes with
      // a single non-number. We could track the variant instead, and disable
      // speculation only when it changes.
      can_use_type_feedback = false;
    }
  }

  DirectHandle<Map> initial_map;
  ASSIGN_RETURN_FAILURE_ON_EXCEPTION(
      isolate, initial_map,
      JSFunction::GetDerivedMap(isolate, constructor, new_target));

  ElementsKind initial_kind = can_use_type_feedback
                                  ? site.ToHandleChecked()->GetElementsKind()
                                  : initial_map->elements_kind();
  ElementsKind to_kind =
      holey ? GetHoleyElementsKind(initial_kind) : initial_kind;

  if (argv.length() > 1 || (argv.length() == 1 && !IsNumber(argv[0]))) {
    to_kind = JSObject::GetTransitionedElementsKind(
        isolate, initial_kind, FullObjectSlot(argv.address_of_arg_at(0)),
        argv.length(), ALLOW_CONVERTED_DOUBLE_ELEMENTS);
  }

  if (to_kind != initial_kind) {
    // Update the allocation site info to reflect the advice alteration.
    DirectHandle<AllocationSite> site_handle;
    if (site.ToHandle(&site_handle)) site_handle->SetElementsKind(to_kind);
  }

  // We should allocate with an initial map that reflects the allocation site
  // advice. Therefore we use AllocateJSObjectFromMap instead of passing
  // the constructor.
  initial_map = Map::AsElementsKind(isolate, initial_map, to_kind);

  // If we don't care to track arrays of to_kind ElementsKind, then
  // don't pass the allocation site for them.
  MaybeDirectHandle<AllocationSite> allocation_site;
  if (AllocationSite::ShouldTrack(to_kind)) {
    allocation_site = site;
  }

  DirectHandle<JSArray> array = Cast<JSArray>(factory->NewJSObjectFromMap(
      initial_map, AllocationType::kYoung, allocation_site));

  factory->NewJSArrayStorage(
      array, 0, 0, ArrayStorageAllocationMode::DONT_INITIALIZE_ARRAY_ELEMENTS);

  ElementsKind old_kind = array->GetElementsKind();
  RETURN_FAILURE_ON_EXCEPTION(
      isolate, ArrayConstructInitializeElements(isolate, array, &argv));

  DirectHandle<AllocationSite> site_handle;
  if (site.ToHandle(&site_handle) &&
      (old_kind != array->GetElementsKind() || !can_use_type_feedback ||
       !can_inline_array_constructor)) {
    // Protect against deopt loops by disabling speculating optimizations in
    // some cases.  If there's no allocation site yet, the optimized code will
    // eventually optimistically try to inline and worst case will deopt and
    // set the allocation site itself, or set the CallIC disable speculation
    // bit.
    site_handle->SetSpeculationDisabled();
  }

  return *array;
}

RUNTIME_FUNCTION(Runtime_NormalizeElements) {
  HandleScope scope(isolate);
  DCHECK_EQ(1, args.length());
  DirectHandle<JSObject> array = args.at<JSObject>(0);
  CHECK(!array->HasTypedArrayOrRabGsabTypedArrayElements());
  CHECK(!IsJSGlobalProxy(*array));
  JSObject::NormalizeElements(isolate, array);
  return *array;
}

// GrowArrayElements grows fast kind elements and returns a sentinel Smi if the
// object was normalized or if the key is negative.
RUNTIME_FUNCTION(Runtime_GrowArrayElements) {
  HandleScope scope(isolate);
  DCHECK_EQ(2, args.length());
  DirectHandle<JSObject> object = args.at<JSObject>(0);
  ElementsKind kind = object->GetElementsKind();
  CHECK(IsFastElementsKind(kind));
  int value = args.smi_value_at(1);
  if (value < 0) return Smi::zero();
  uint32_t index = static_cast<uint32_t>(value);

  uint32_t capacity = object->elements()->ulength().value();

  if (index >= capacity) {
    bool has_grown;
    ASSIGN_RETURN_FAILURE_ON_EXCEPTION(
        isolate, has_grown,
        object->GetElementsAccessor()->GrowCapacity(isolate, object, index));
    if (!has_grown) {
      return Smi::zero();
    }
  }

  return object->elements();
}

// ES6 22.1.2.2 Array.isArray
RUNTIME_FUNCTION(Runtime_ArrayIsArray) {
  HandleScope shs(isolate);
  DCHECK_EQ(1, args.length());
  DirectHandle<Object> object = args.at(0);
  Maybe<bool> result = Object::IsArray(object);
  MAYBE_RETURN(result, ReadOnlyRoots(isolate).exception());
  return ReadOnlyRoots(isolate).boolean_value(result.FromJust());
}

RUNTIME_FUNCTION(Runtime_IsArray) {
  SealHandleScope shs(isolate);
  DCHECK_EQ(1, args.length());
  Tagged<Object> obj = args[0];
  return ReadOnlyRoots(isolate).boolean_value(IsJSArray(obj));
}

RUNTIME_FUNCTION(Runtime_ArraySpeciesConstructor) {
  HandleScope scope(isolate);
  DCHECK_EQ(1, args.length());
  DirectHandle<JSAny> original_array = args.at<JSAny>(0);
  RETURN_RESULT_OR_FAILURE(
      isolate, Object::ArraySpeciesConstructor(isolate, original_array));
}

// ES7 22.1.3.11 Array.prototype.includes
RUNTIME_FUNCTION(Runtime_ArrayIncludes_Slow) {
  HandleScope shs(isolate);
  DCHECK_EQ(3, args.length());
  DirectHandle<Object> search_element = args.at(1);
  Handle<Object> from_index = args.at(2);

  // Let O be ? ToObject(this value).
  DirectHandle<JSReceiver> object;
  ASSIGN_RETURN_FAILURE_ON_EXCEPTION(
      isolate, object,
      Object::ToObject(isolate, Handle<Object>(args[0], isolate)));

  // Let len be ? ToLength(? Get(O, "length")).
  int64_t len;
  {
    if (object->map()->instance_type() == JS_ARRAY_TYPE) {
      uint32_t len32 = 0;
      bool success =
          Object::ToArrayLength(Cast<JSArray>(*object)->length(), &len32);
      DCHECK(success);
      USE(success);
      len = len32;
    } else {
      DirectHandle<Object> len_;
      ASSIGN_RETURN_FAILURE_ON_EXCEPTION(
          isolate, len_,
          Object::GetProperty(isolate, object,
                              isolate->factory()->length_string()));

      ASSIGN_RETURN_FAILURE_ON_EXCEPTION(isolate, len_,
                                         Object::ToLength(isolate, len_));
      len = static_cast<int64_t>(Object::NumberValue(*len_));
      DCHECK_EQ(len, Object::NumberValue(*len_));
    }
  }

  if (len == 0) return ReadOnlyRoots(isolate).false_value();

  // Let n be ? ToInteger(fromIndex). (If fromIndex is undefined, this step
  // produces the value 0.)
  int64_t index = 0;
  if (!IsUndefined(*from_index)) {
    double start_from;
    ASSIGN_RETURN_FAILURE_ON_EXCEPTION(
        isolate, start_from, Object::IntegerValue(isolate, from_index));

    if (start_from >= len) return ReadOnlyRoots(isolate).false_value();
    if (V8_LIKELY(std::isfinite(start_from))) {
      if (start_from < 0) {
        index = static_cast<int64_t>(std::max<double>(start_from + len, 0));
      } else {
        index = start_from;
      }
    }

    DCHECK_GE(index, 0);
  }

  // If the receiver is not a special receiver type, and the length is a valid
  // element index, perform fast operation tailored to specific ElementsKinds.
  if (!IsSpecialReceiverMap(object->map()) &&
      len <= JSObject::kMaxElementCount &&
      JSObject::PrototypeHasNoElements(isolate, Cast<JSObject>(*object))) {
    DirectHandle<JSObject> obj = Cast<JSObject>(object);
    ElementsAccessor* elements = obj->GetElementsAccessor();
    Maybe<bool> result =
        elements->IncludesValue(isolate, obj, search_element, index, len);
    MAYBE_RETURN(result, ReadOnlyRoots(isolate).exception());
    return *isolate->factory()->ToBoolean(result.FromJust());
  }

  // Otherwise, perform slow lookups for special receiver types.
  for (; index < len; ++index) {
    HandleScope iteration_hs(isolate);

    // Let elementK be the result of ? Get(O, ! ToString(k)).
    DirectHandle<Object> element_k;
    {
      PropertyKey key(isolate, static_cast<double>(index));
      LookupIterator it(isolate, object, key);
      ASSIGN_RETURN_FAILURE_ON_EXCEPTION(isolate, element_k,
                                         Object::GetProperty(&it));
    }

    // If SameValueZero(searchElement, elementK) is true, return true.
    if (Object::SameValueZero(*search_element, *element_k)) {
      return ReadOnlyRoots(isolate).true_value();
    }
  }
  return ReadOnlyRoots(isolate).false_value();
}

RUNTIME_FUNCTION(Runtime_ArrayIndexOf) {
  HandleScope hs(isolate);
  DCHECK_EQ(3, args.length());
  DirectHandle<Object> search_element = args.at(1);
  Handle<Object> from_index = args.at(2);

  // Let O be ? ToObject(this value).
  DirectHandle<JSReceiver> object;
  ASSIGN_RETURN_FAILURE_ON_EXCEPTION(
      isolate, object,
      Object::ToObject(isolate, args.at(0), "Array.prototype.indexOf"));

  // Let len be ? ToLength(? Get(O, "length")).
  int64_t len;
  {
    if (IsJSArray(*object)) {
      uint32_t len32 = 0;
      bool success =
          Object::ToArrayLength(Cast<JSArray>(*object)->length(), &len32);
      DCHECK(success);
      USE(success);
      len = len32;
    } else {
      DirectHandle<Object> len_;
      ASSIGN_RETURN_FAILURE_ON_EXCEPTION(
          isolate, len_,
          Object::GetProperty(isolate, object,
                              isolate->factory()->length_string()));

      ASSIGN_RETURN_FAILURE_ON_EXCEPTION(isolate, len_,
                                         Object::ToLength(isolate, len_));
      len = static_cast<int64_t>(Object::NumberValue(*len_));
      DCHECK_EQ(len, Object::NumberValue(*len_));
    }
  }

  if (len == 0) return Smi::FromInt(-1);

  // Let n be ? ToInteger(fromIndex). (If fromIndex is undefined, this step
  // produces the value 0.)
  int64_t start_from;
  {
    double fp;
    ASSIGN_RETURN_FAILURE_ON_EXCEPTION(
        isolate, fp, Object::IntegerValue(isolate, from_index));
    if (fp > len) return Smi::FromInt(-1);
    if (V8_LIKELY(fp >=
                  static_cast<double>(std::numeric_limits<int64_t>::min()))) {
      DCHECK(fp < static_cast<double>(std::numeric_limits<int64_t>::max()));
      start_from = static_cast<int64_t>(fp);
    } else {
      start_from = std::numeric_limits<int64_t>::min();
    }
  }

  int64_t index;
  if (start_from >= 0) {
    index = start_from;
  } else {
    index = len + start_from;
    if (index < 0) {
      index = 0;
    }
  }

  // If the receiver is not a special receiver type, and the length fits
  // uint32_t, perform fast operation tailored to specific ElementsKinds.
  if (!IsSpecialReceiverMap(object->map()) && len <= kMaxUInt32 &&
      JSObject::PrototypeHasNoElements(isolate, Cast<JSObject>(*object))) {
    DirectHandle<JSObject> obj = Cast<JSObject>(object);
    ElementsAccessor* elements = obj->GetElementsAccessor();
    Maybe<int64_t> result = elements->IndexOfValue(isolate, obj, search_element,
                                                   static_cast<uint32_t>(index),
                                                   static_cast<uint32_t>(len));
    MAYBE_RETURN(result, ReadOnlyRoots(isolate).exception());
    return *isolate->factory()->NewNumberFromInt64(result.FromJust());
  }

  if (V8_UNLIKELY(v8_flags.fast_api_indexof &&
                  object->map()->has_indexed_interceptor() &&
                  len <= kMaxUInt32)) {
    DirectHandle<InterceptorInfo> interceptor(
        object->map()->GetIndexedInterceptor(), isolate);

    if (!interceptor->non_masking() && interceptor->has_index_of()) {
      PropertyCallbackArguments arguments(isolate, Cast<JSObject>(*object));
      uint32_t actual_length = static_cast<uint32_t>(len);
      uint32_t result = arguments.CallIndexedIndexOf(
          isolate, interceptor, search_element, static_cast<uint32_t>(index),
          actual_length, &actual_length);
      // An exception was thrown in the interceptor. Propagate.
      RETURN_FAILURE_IF_EXCEPTION_DETECTOR(isolate, arguments);
      if (result != kMaxUInt32) {
        return *isolate->factory()->NewNumberFromUint(result);
      }
      // The needle was not found in the indexed interceptor, however,
      // we might still need to keep on searching in case the length value
      // is bigger than the number of elements in the indexed interceptor.
      if (len <= actual_length) {
        // The interceptor covers the whole range.
        return Smi::FromInt(-1);
      }
      if (JSObject::PrototypeHasNoElements(isolate, Cast<JSObject>(*object))) {
        return Smi::FromInt(-1);
      }
      // Keep on searching.
      index = actual_length;
    }
  }

  // Otherwise, perform slow lookups for special receiver types.
  for (; index < len; ++index) {
    HandleScope iteration_hs(isolate);
    // Let elementK be the result of ? Get(O, ! ToString(k)).
    DirectHandle<Object> element_k;
    {
      PropertyKey key(isolate, static_cast<double>(index));
      LookupIterator it(isolate, object, key);
      Maybe<bool> present = JSReceiver::HasProperty(&it);
      MAYBE_RETURN(present, ReadOnlyRoots(isolate).exception());
      if (!present.FromJust()) continue;
      ASSIGN_RETURN_FAILURE_ON_EXCEPTION(isolate, element_k,
                                         Object::GetProperty(&it));
      if (Object::StrictEquals(*search_element, *element_k)) {
        return *isolate->factory()->NewNumberFromInt64(index);
      }
    }
  }
  return Smi::FromInt(-1);
}

}  // namespace internal
}  // namespace v8

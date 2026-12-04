// Application properties to and from their AMQP types. rhea (bundled with the
// SDK) encodes a bare JS number as uint/ulong when positive, so typed values
// are built here explicitly; the SDK hands them to rhea unchanged.
import rhea from 'rhea';
import type { PropertyType } from '../../../shared/types';
import { coercePropertyValue, inferPropertyType } from '../../../shared/properties';

/** Properties as the SDK sends them: AMQP-typed values (rhea Typed / Date / primitives). */
export type AmqpProperties = Record<string, string | number | boolean | Date | null>;

export function toAmqpProperties(
  props: Record<string, unknown> | undefined,
  types: Record<string, PropertyType> | undefined,
): AmqpProperties | undefined {
  if (!props) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(props)) {
    const type = types?.[key] ?? inferPropertyType(value);
    // Anything without a known type (e.g. binary) goes out as received.
    out[key] = type ? toAmqpValue(key, value, type) : value;
  }
  // Typed values are what rhea's encoder expects; the SDK's type is narrower.
  return out as AmqpProperties;
}

function toAmqpValue(key: string, value: unknown, type: PropertyType): unknown {
  const v = coercePropertyValue(key, value, type);
  switch (type) {
    case 'int':
      return rhea.types.wrap_int(v as number);
    case 'long':
      return rhea.types.wrap_long(v as number);
    case 'double':
      return rhea.types.wrap_double(v as number);
    case 'datetime':
      // rhea encodes a Date as an AMQP timestamp.
      return new Date(v as string);
    default:
      return v;
  }
}

/**
 * Received properties for the renderer, with their types. Timestamps arrive
 * as Dates (receivers use skipConvertingDate) and become ISO strings.
 */
export function fromAmqpProperties(props: Record<string, unknown> | undefined): {
  properties?: Record<string, unknown>;
  propertyTypes?: Record<string, PropertyType>;
} {
  if (!props) return {};
  const properties: Record<string, unknown> = {};
  const propertyTypes: Record<string, PropertyType> = {};
  for (const [key, value] of Object.entries(props)) {
    const type = inferPropertyType(value);
    if (type) propertyTypes[key] = type;
    properties[key] =
      value instanceof Date ? (Number.isNaN(value.getTime()) ? null : value.toISOString()) : value;
  }
  return { properties, propertyTypes };
}

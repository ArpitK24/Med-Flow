import {
  registerDecorator,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
  ValidationArguments,
  isInt,
  isPositive,
} from 'class-validator';
import { Transform, TransformFnParams } from 'class-transformer';

/**
 * Custom validation decorator for enum fields.
 * Validates that a value is one of the enum's values.
 *
 * @param enumObj - The enum object to validate against
 * @param validationOptions - Optional class-validator options
 */
export function IsEnumField(
  enumObj: Record<string, string | number>,
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return function (target: object, propertyName: string | symbol): void {
    const enumValues: (string | number)[] = Object.values(enumObj);

    registerDecorator({
      target: target.constructor,
      propertyName: propertyName as string,
      options: validationOptions,
      constraints: [enumValues],
      validator: IsEnumFieldConstraint,
    });
  };
}

@ValidatorConstraint({ name: 'isEnumField', async: false })
class IsEnumFieldConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args?: ValidationArguments): boolean {
    if (!args) return false;
    const [enumValues]: [(string | number)[]] = args.constraints as [(string | number)[]];
    return enumValues.includes(value as string | number);
  }

  defaultMessage(args?: ValidationArguments): string {
    if (!args) return 'Value must be one of the allowed enum values';
    const [enumValues]: [(string | number)[]] = args.constraints as [(string | number)[]];
    return `${args.property} must be one of: ${enumValues.join(', ')}`;
  }
}

/**
 * Custom validation decorator that treats empty strings as undefined.
 * Combines @IsOptional() behavior with @Transform to normalize empty strings.
 *
 * Useful for query parameters where `?field=` should be treated as absent.
 */
export function IsOptionalField(validationOptions?: ValidationOptions): PropertyDecorator {
  return function (target: object, propertyName: string | symbol): void {
    Transform(({ value }: TransformFnParams): unknown => {
      if (typeof value === 'string' && value.trim() === '') {
        return undefined;
      }
      return value;
    })(target, propertyName);

    registerDecorator({
      target: target.constructor,
      propertyName: propertyName as string,
      options: validationOptions,
      validator: {
        validate(value: unknown): boolean {
          return value === undefined || value === null;
        },
        defaultMessage(args?: ValidationArguments): string {
          return args ? `${args.property} should be optional` : 'Value should be optional';
        },
      },
    });
  };
}

/**
 * Custom validation decorator for positive integers.
 * Validates that the value is an integer greater than 0.
 */
export function IsPositiveInt(validationOptions?: ValidationOptions): PropertyDecorator {
  return function (target: object, propertyName: string | symbol): void {
    registerDecorator({
      target: target.constructor,
      propertyName: propertyName as string,
      options: validationOptions,
      validator: IsPositiveIntConstraint,
    });
  };
}

@ValidatorConstraint({ name: 'isPositiveInt', async: false })
class IsPositiveIntConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === 'number' && isInt(value) && isPositive(value);
  }

  defaultMessage(args?: ValidationArguments): string {
    return args ? `${args.property} must be a positive integer greater than 0` : 'Value must be a positive integer greater than 0';
  }
}
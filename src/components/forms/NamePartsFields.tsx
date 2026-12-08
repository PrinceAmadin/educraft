"use client";

import * as React from "react";
import type { FieldErrors, FieldValues, UseFormRegister } from "react-hook-form";
import { Field } from "@/components/forms/Field";
import { Input } from "@/components/ui/input";
import { NAME_PART_MAX, NAME_PARTS_TEXT } from "@/lib/call-name";

interface NameFieldValues extends FieldValues {
  surname?: string;
  firstName?: string;
  middleName?: string;
}

/**
 * Surname, first name and an optional middle name (founder, 6 Dec 2026).
 * Rendered as three siblings so they sit in the parent form's grid. The server
 * composes the full name (surname first) and greets by the first name.
 */
export function NamePartsFields<T extends FieldValues = any>({
  register,
  errors,
  idPrefix = "",
}: {
  register: UseFormRegister<T>;
  errors: FieldErrors<T>;
  /** Keeps ids unique when a page holds more than one form. */
  idPrefix?: string;
}) {
  // react-hook-form's path types cannot see through the generic here.
  const reg = register as unknown as UseFormRegister<NameFieldValues>;
  const err = errors as FieldErrors<NameFieldValues>;
  const id = (name: string) => `${idPrefix}${name}`;
  return (
    <>
      <Field label={NAME_PARTS_TEXT.surname} required htmlFor={id("surname")} error={err.surname?.message as string | undefined}>
        <Input id={id("surname")} autoComplete="family-name" maxLength={NAME_PART_MAX} {...reg("surname")} />
      </Field>
      <Field
        label={NAME_PARTS_TEXT.firstName}
        required
        htmlFor={id("firstName")}
        error={err.firstName?.message as string | undefined}
        hint={NAME_PARTS_TEXT.hint}
      >
        <Input id={id("firstName")} autoComplete="given-name" maxLength={NAME_PART_MAX} {...reg("firstName")} />
      </Field>
      <Field
        label={NAME_PARTS_TEXT.middleName}
        htmlFor={id("middleName")}
        error={err.middleName?.message as string | undefined}
        hint={NAME_PARTS_TEXT.middleHint}
      >
        <Input id={id("middleName")} autoComplete="additional-name" maxLength={NAME_PART_MAX} {...reg("middleName")} />
      </Field>
    </>
  );
}

/** "With Data Analysis" means the base option reads "Without Data Analysis". */
export function baseOptionLabel(variants: { name: string }[]): string {
  if (variants.length > 0 && variants.every((v) => /^with\s/i.test(v.name))) {
    return `Without ${variants[0].name.replace(/^with\s/i, "")}`;
  }
  return "Standard";
}

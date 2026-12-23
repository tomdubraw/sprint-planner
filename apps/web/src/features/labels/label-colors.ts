import type { LabelColor } from "@/api/queries/labels";

// Fixed palette (like the priorities): a tinted background with a text colour that stays readable
// on it, in light and in dark mode. Full class names so Tailwind finds them.
const COLORS: Record<LabelColor, { chip: string; dot: string }> = {
  gray: {
    chip: "bg-gray-100 text-gray-800 dark:bg-gray-500/25 dark:text-gray-200",
    dot: "bg-gray-500",
  },
  red: {
    chip: "bg-red-100 text-red-800 dark:bg-red-500/25 dark:text-red-200",
    dot: "bg-red-500",
  },
  orange: {
    chip: "bg-orange-100 text-orange-900 dark:bg-orange-500/25 dark:text-orange-200",
    dot: "bg-orange-500",
  },
  yellow: {
    chip: "bg-yellow-100 text-yellow-900 dark:bg-yellow-500/25 dark:text-yellow-200",
    dot: "bg-yellow-500",
  },
  green: {
    chip: "bg-green-100 text-green-800 dark:bg-green-500/25 dark:text-green-200",
    dot: "bg-green-500",
  },
  teal: {
    chip: "bg-teal-100 text-teal-800 dark:bg-teal-500/25 dark:text-teal-200",
    dot: "bg-teal-500",
  },
  blue: {
    chip: "bg-blue-100 text-blue-800 dark:bg-blue-500/25 dark:text-blue-200",
    dot: "bg-blue-500",
  },
  purple: {
    chip: "bg-purple-100 text-purple-800 dark:bg-purple-500/25 dark:text-purple-200",
    dot: "bg-purple-500",
  },
  pink: {
    chip: "bg-pink-100 text-pink-800 dark:bg-pink-500/25 dark:text-pink-200",
    dot: "bg-pink-500",
  },
};

export const LABEL_COLORS = Object.keys(COLORS) as LabelColor[];

/** Background and text classes of a label chip. */
export const labelColorClass = (color: LabelColor): string => COLORS[color].chip;

/** Solid class of a colour swatch. */
export const labelDotClass = (color: LabelColor): string => COLORS[color].dot;

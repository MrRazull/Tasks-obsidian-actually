/** The order used to interpret ambiguous numeric task dates such as 04/11/2027. */
export type DateInputOrder = 'month-first' | 'day-first';

export const DEFAULT_DATE_INPUT_ORDER: DateInputOrder = 'month-first';

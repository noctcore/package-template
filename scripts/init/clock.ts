/** The one place init reads the time, so the year of the licence can be fixed in a test. */
export const currentYear = () => new Date().getFullYear();

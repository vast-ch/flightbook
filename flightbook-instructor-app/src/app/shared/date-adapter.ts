import { MatDateFormats, NativeDateAdapter } from '@angular/material/core';

/** The date picker's formats and adapter (dd.MM.yyyy, weeks start on Monday), provided app-wide in app.config.ts. */
const MOMENT_DATETIME_FORMAT = 'DD.MM.YYYY HH:mm';

export const CUSTOM_DATE_FORMATS: MatDateFormats = {
  parse: {
    dateInput: MOMENT_DATETIME_FORMAT,
  },
  display: {
    dateInput: MOMENT_DATETIME_FORMAT,
    monthYearLabel: 'MMM YYYY',
    dateA11yLabel: 'LL',
    monthYearA11yLabel: 'MMMM YYYY',
  },
};

export class CustomDateAdapter extends NativeDateAdapter {
  override getFirstDayOfWeek(): number {
    return 1; // Monday is the first day of the week
  }
  
  override format(date: Date, displayFormat: Object): string {
    let day = date.getDate();
    let month = date.getMonth() + 1;
    let year = date.getFullYear();
    return this._to2digit(day) + '.' + this._to2digit(month) + '.' + year;
  }

  override parse(value: any): Date | null {
    if (typeof value === 'string') {
      const parts = value.split('.');
      if (parts.length === 3) {
        const day = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1; // Month is 0-indexed
        const year = parseInt(parts[2], 10);
        
        if (!isNaN(day) && !isNaN(month) && !isNaN(year)) {
          return new Date(year, month, day);
        }
      }
    }
    return super.parse(value);
  }

  private _to2digit(n: number) {
    return ('00' + n).slice(-2);
  }
}

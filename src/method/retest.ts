import { RANGES } from './ranges.v1.js';

const dayNumber = (iso: string): number => {            // dias desde uma época fixa, algoritmo "days from civil"
  const [y, m, d] = iso.split('-').map(Number);
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const mp = (m + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe;
};
export const isRetestDue = (measuredOn: string, today: string): boolean => dayNumber(today) - dayNumber(measuredOn) > RANGES.retestAfterDays;

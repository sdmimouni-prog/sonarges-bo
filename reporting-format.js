// All SONARGES amounts are entered in Moroccan dirhams (MAD). No currency conversion.
export const REPORTING_CURRENCY = 'MAD';

const decimal = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const formatMoney = amount => amount == null ? '—' : `${decimal.format(amount)} ${REPORTING_CURRENCY}`;

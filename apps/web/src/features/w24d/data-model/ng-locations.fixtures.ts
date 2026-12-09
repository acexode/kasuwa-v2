// W24-D phase 1 sample data, replaced by the API in phase 2.
export const NG_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu',
  'Federal Capital Territory', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger',
  'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
];

/** A few states with their LGAs; the API answers every state. */
export const NG_LGAS: Record<string, string[]> = {
  Lagos: ['Agege', 'Ajeromi-Ifelodun', 'Alimosho', 'Amuwo-Odofin', 'Apapa', 'Badagry', 'Epe', 'Eti-Osa', 'Ibeju-Lekki', 'Ifako-Ijaiye', 'Ikeja', 'Ikorodu', 'Kosofe', 'Lagos Island', 'Lagos Mainland', 'Mushin', 'Ojo', 'Oshodi-Isolo', 'Shomolu', 'Surulere'],
  Kano: ['Dala', 'Fagge', 'Gwale', 'Kano Municipal', 'Nasarawa', 'Tarauni', 'Ungogo'],
  Rivers: ['Obio-Akpor', 'Port Harcourt', 'Eleme', 'Okrika', 'Oyigbo'],
  'Federal Capital Territory': ['Abaja', 'Bwari', 'Gwagwalada', 'Kuje', 'Municipal Area Council'],
  Oyo: ['Ibadan North', 'Ibadan South-West', 'Ogbomosho North', 'Ona Ara'],
  Kaduna: ['Chikun', 'Kaduna North', 'Kaduna South', 'Zaria'],
  Anambra: ['Aguata', 'Awka South', 'Nnewi North', 'Onitsha North'],
};

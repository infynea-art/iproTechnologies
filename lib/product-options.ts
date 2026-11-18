type Upgrade = {
  capacity: string;
  extraPrice: number;
};

type AdvanceCheckout = {
  // Omit a capacity to book the included RAM or SSD for that field.
  ram?: string;
  ssd?: string;
  amount: number;
  // Use a store-issued HTTPS checkout link for this exact configuration.
  url: string;
};

export type ProductOptions = {
  photos?: { src: string; alt: string }[];
  video?: { src: string; captions?: string };
  upgrades?: { ram?: Upgrade[]; ssd?: Upgrade[] };
  advanceCheckouts?: AdvanceCheckout[];
};

// Key store-provided media, upgrade prices and checkout links by listing ID.
export const productOptions: Partial<Record<string, ProductOptions>> = {};

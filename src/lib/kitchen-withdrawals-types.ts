export type KitchenWithdrawalDirection = "in" | "out";

export type KitchenWithdrawalItem = {
  id: string;
  name: string;
  unit: string;
  active: boolean;
};

export type KitchenWithdrawalMovement = {
  id: string;
  itemId: string;
  itemName: string;
  unit: string;
  direction: KitchenWithdrawalDirection;
  movementDate: string;
  quantity: number;
  unitPrice: number;
  total: number;
  note: string;
  recipient: string;
  createdAt?: string;
};

export type KitchenWithdrawalBalance = {
  itemId: string;
  name: string;
  unit: string;
  totalIn: number;
  totalOut: number;
  balance: number;
  lastUnitPrice: number;
  stockValue: number;
  lastMovementDate: string;
};

export type KitchenWithdrawalBundle = {
  items: KitchenWithdrawalItem[];
  movements: KitchenWithdrawalMovement[];
  balances: KitchenWithdrawalBalance[];
};

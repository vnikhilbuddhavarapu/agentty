export interface Identity {
  email: string;
  uid: string;
  name: string | null;
  source: "access" | "dev";
}

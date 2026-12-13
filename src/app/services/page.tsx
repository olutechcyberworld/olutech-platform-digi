import { redirect } from "next/navigation";

// The two doors are the entrance to every service (patch 0013), so the old all-in-one directory sends visitors to them.
export default function ServicesPage(): never {
  redirect("/");
}

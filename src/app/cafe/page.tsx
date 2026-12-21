import { permanentRedirect } from "next/navigation";

/** The cafe used to be one door among several, at /cafe. It is the whole site now, so the old address goes to the home page. */
export default function Page() {
  permanentRedirect("/");
}

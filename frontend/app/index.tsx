import { Redirect } from "expo-router";

import { useAuth } from "@/src/auth";
import { homeRoute } from "@/src/home";

export default function Index() {
  const { user } = useAuth();
  return <Redirect href={homeRoute(user)} />;
}

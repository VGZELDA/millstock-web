import { useLocalSearchParams } from "expo-router";
import { ProductForm } from "@/src/components/add-product-form";
import { resetOnLeave } from "@/src/components/reset-on-leave";

function AddProduct() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return <ProductForm id={id} />;
}

export default resetOnLeave(AddProduct);

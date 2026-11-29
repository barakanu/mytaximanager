import { Bone, Loading } from "@/components/ui/skeleton";

/**
 * The door while the server decides which form to draw: the title and its
 * line, two fields, the one button. The mark and the name above are the
 * layout's and stay put; drawing them again here would show them twice.
 */
export default function SignInLoading() {
  return (
    <Loading>
      <div className="flex flex-col gap-8" aria-hidden>
        <div className="flex flex-col gap-3">
          <Bone className="rounded-control h-7 w-48" />
          <Bone className="h-4 w-64 max-w-full" />
        </div>
        <div className="flex flex-col gap-4">
          {["a", "b"].map((key) => (
            <div key={key} className="flex flex-col gap-2">
              <Bone className="h-3.5 w-24" />
              <Bone shape="control" className="w-full" />
            </div>
          ))}
          <Bone shape="control" className="mt-2 h-13 w-full" />
        </div>
      </div>
    </Loading>
  );
}

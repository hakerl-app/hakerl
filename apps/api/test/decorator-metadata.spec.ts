// Guard for the test toolchain. Nest resolves constructor parameters from the "design:paramtypes"
// metadata that the compiler emits. In tests the transform is done by Vite (oxc), which reads
// experimentalDecorators and emitDecoratorMetadata from the tsconfig.json that includes the file.
// If this test fails: check that the file is covered by "include" in tsconfig.json, then delete
// node_modules/.vitest-cache (Vitest does not invalidate its module cache on tsconfig changes).
import "reflect-metadata";
import { Injectable } from "@nestjs/common";
import { expect, it } from "vitest";

@Injectable()
class Dependency {}

@Injectable()
class Consumer {
  constructor(readonly dependency: Dependency) {}
}

it("emits constructor parameter types for decorated classes", () => {
  expect(Reflect.getMetadata("design:paramtypes", Consumer)).toEqual([Dependency]);
});

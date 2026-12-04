/**
 * Guard test: Nest resolves constructor dependencies from emitted decorator metadata.
 * Vitest (Vite 8 / oxc) honours emitDecoratorMetadata from tsconfig; if a tooling upgrade
 * stops emitting it, DI silently yields undefined, and this test fails first.
 */
import { Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';

@Injectable()
class Dep {
  value = 42;
}
@Injectable()
class Consumer {
  constructor(readonly dep: Dep) {}
}
@Module({ providers: [Dep, Consumer] })
class ProbeModule {}

it('resolves constructor injection by type (decorator metadata emitted)', async () => {
  const ref = await Test.createTestingModule({ imports: [ProbeModule] }).compile();
  expect(ref.get(Consumer).dep?.value).toBe(42);
});

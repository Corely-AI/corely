import { DataModule } from "@corely/data";
import { Module } from "@nestjs/common";
import { SpendOriginalFingerprints } from "./infrastructure/prisma/spend-original-fingerprints";

@Module({
  imports: [DataModule],
  providers: [SpendOriginalFingerprints],
  exports: [SpendOriginalFingerprints],
})
export class SpendOriginalsModule {}

import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ExtractCalls } from './extract-calls';
import { ExtractController } from './extract.controller';
import { ExtractService } from './extract.service';

@Module({
  imports: [AuthModule],
  controllers: [ExtractController],
  providers: [ExtractService, ExtractCalls],
  // ExtractService: the eval script calls it directly. ExtractCalls: reused by /triage.
  exports: [ExtractService, ExtractCalls],
})
export class ExtractModule {}

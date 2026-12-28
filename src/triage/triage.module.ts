import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ExtractModule } from '../extract/extract.module';
import { TriageController } from './triage.controller';
import { TriageService } from './triage.service';

@Module({
  imports: [AuthModule, ExtractModule], // ExtractModule provides the ask → validate → repair calls
  controllers: [TriageController],
  providers: [TriageService],
  exports: [TriageService], // the eval script calls the service directly
})
export class TriageModule {}

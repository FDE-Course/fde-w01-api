import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ExtractCalls } from './extract-calls';
import { ExtractController } from './extract.controller';
import { ExtractService } from './extract.service';

@Module({
  imports: [AuthModule],
  controllers: [ExtractController],
  providers: [ExtractService, ExtractCalls],
  exports: [ExtractService], // the eval script calls the service directly
})
export class ExtractModule {}

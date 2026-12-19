import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminController } from './admin.controller';
import { UsageRepository } from './usage.repository';

@Module({
  imports: [AuthModule],
  controllers: [AdminController],
  providers: [UsageRepository],
})
export class AdminModule {}

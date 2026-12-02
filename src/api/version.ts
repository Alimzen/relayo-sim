import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { UpdateChecker } from '../updates/updates.js';
import { PlatformAdminGuard } from './auth.js';

/** For platform admins: the version running, and the newest release when it is newer (the panel's update notice). */
@Controller('v1/admin/version')
@UseGuards(PlatformAdminGuard)
export class VersionController {
  constructor(@Inject(UpdateChecker) private readonly updates: UpdateChecker) {}

  @Get()
  get() {
    return this.updates.info();
  }
}

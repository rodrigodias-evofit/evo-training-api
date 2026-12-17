import { Body, Controller, Delete, Get, HttpCode, HttpException, Param, Post } from '@nestjs/common';
import { ChangePasswordDto, SessionIdParamDto, TermsAcceptanceDto } from './dto/me.dto.js';

// Etapa 1 (contrato): as rotas existem e respondem 501 até a etapa 2.
const notImplemented = (): never => {
  throw new HttpException('NOT_IMPLEMENTED', 501);
};

@Controller('v1/me')
export class MeController {
  @Get()
  me(): never {
    return notImplemented();
  }

  @Post('password')
  @HttpCode(204)
  changePassword(@Body() body: ChangePasswordDto): never {
    void body;
    return notImplemented();
  }

  @Get('sessions')
  listSessions(): never {
    return notImplemented();
  }

  @Delete('sessions/:sessionId')
  @HttpCode(204)
  revokeSession(@Param() params: SessionIdParamDto): never {
    void params;
    return notImplemented();
  }

  @Delete('sessions')
  @HttpCode(204)
  revokeOtherSessions(): never {
    return notImplemented();
  }

  @Get('terms')
  terms(): never {
    return notImplemented();
  }

  @Post('terms-acceptances')
  @HttpCode(204)
  acceptTerms(@Body() body: TermsAcceptanceDto): never {
    void body;
    return notImplemented();
  }
}

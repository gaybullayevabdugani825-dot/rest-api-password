import { Injectable, UnauthorizedException, BadRequestException, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { User } from '../users/entities/user.entity';
import { RegisterDto, LoginDto, VerifyOtpDto, ResendOtpDto, ForgotPasswordDto, ResetPasswordDto, ChangePasswordDto } from './dto';

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User)
    private userRepository: Repository<User>,
    private jwtService: JwtService,
  ) {}

  // OTP generatsiya qilish
  private generateOTP(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  // Email yuborish 
  private async sendEmail(email: string, subject: string, content: string): Promise<void> {
    console.log(`
===== EMAIL =====
To: ${email}
Subject: ${subject}
Content: ${content}
=================
    `);
    
  }

  async register(registerDto: RegisterDto) {
    const { email, password, name } = registerDto;

    // Foydalanuvchi mavjudligini tekshirish
    const existingUser = await this.userRepository.findOne({ where: { email } });
    if (existingUser) {
      throw new BadRequestException('Bu email allaqachon royxatdan otgan');
    }

    // Parolni hashlash
    const hashedPassword = await bcrypt.hash(password, 10);

    // OTP yaratish
    const otp = this.generateOTP();
    const otpExpiry = new Date();
    otpExpiry.setMinutes(otpExpiry.getMinutes() + 10); // 10 daqiqa amal qiladi

    // Foydalanuvchini saqlash
    const user = this.userRepository.create({
      email,
      password: hashedPassword,
      name,
      otp,
      otpExpiry,
      isEmailVerified: false,
    });

    await this.userRepository.save(user);

    // OTP yuborish
    await this.sendEmail(
      email,
      'Email Tasdiqlash',
      `Sizning tasdiqlash kodingiz: ${otp}. Kod 10 daqiqa davomida amal qiladi.`
    );

    return {
      message: 'Royxatdan otish muvaffaqiyatli. Emailingizga OTP yuborildi.',
      email: user.email,
    };
  }

  async verifyOtp(verifyOtpDto: VerifyOtpDto) {
    const { email, otp } = verifyOtpDto;

    const user = await this.userRepository.findOne({ where: { email } });
    if (!user) {
      throw new NotFoundException('Foydalanuvchi topilmadi');
    }

    if (user.isEmailVerified) {
      throw new BadRequestException('Email allaqachon tasdiqlangan');
    }

    if (user.otp !== otp) {
      throw new BadRequestException('Noto\'g\'ri OTP');
    }

    // 
    if (user.otpExpiry && new Date() > user.otpExpiry) {
  throw new BadRequestException('OTP muddati tugagan');
}


    // Email tasdiqlanganligini belgilash
    user.isEmailVerified = true;
    user.otp = null;
    user.otpExpiry = null;
    await this.userRepository.save(user);

    return { message: 'Email muvaffaqiyatli tasdiqlandi' };
  }

  async resendOtp(resendOtpDto: ResendOtpDto) {
    const { email } = resendOtpDto;

    const user = await this.userRepository.findOne({ where: { email } });
    if (!user) {
      throw new NotFoundException('Foydalanuvchi topilmadi');
    }

    if (user.isEmailVerified) {
      throw new BadRequestException('Email allaqachon tasdiqlangan');
    }

    // Yangi OTP yaratish
    const otp = this.generateOTP();
    const otpExpiry = new Date();
    otpExpiry.setMinutes(otpExpiry.getMinutes() + 10);

    user.otp = otp;
    user.otpExpiry = otpExpiry;
    await this.userRepository.save(user);

    // OTP yuborish
    await this.sendEmail(
      email,
      'Yangi Tasdiqlash Kodi',
      `Sizning yangi tasdiqlash kodingiz: ${otp}. Kod 10 daqiqa davomida amal qiladi.`
    );

    return { message: 'Yangi OTP emailingizga yuborildi' };
  }

  async login(loginDto: LoginDto) {
    const { email, password } = loginDto;

    const user = await this.userRepository.findOne({ where: { email } });
    if (!user) {
      throw new UnauthorizedException('Email yoki parol noto\'g\'ri');
    }

    if (!user.isEmailVerified) {
      throw new UnauthorizedException('Iltimos, avval emailingizni tasdiqlang');
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Email yoki parol noto\'g\'ri');
    }

    // JWT token yaratish
    const payload = { sub: user.id, email: user.email };
    const accessToken = this.jwtService.sign(payload);

    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
      },
    };
  }

  async forgotPassword(forgotPasswordDto: ForgotPasswordDto) {
    const { email } = forgotPasswordDto;

    const user = await this.userRepository.findOne({ where: { email } });
    if (!user) {
      
      return { message: 'Agar email mavjud bolsa, parolni tiklash havolasi yuboriladi' };
    }

    // Reset token yaratish
    const resetToken = crypto.randomBytes(32).toString('hex');
    const resetTokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');
    const resetExpiry = new Date();
    resetExpiry.setHours(resetExpiry.getHours() + 1); // 1 soat amal qiladi

    user.resetPasswordToken = resetTokenHash;
    user.resetPasswordExpiry = resetExpiry;
    await this.userRepository.save(user);

    // Reset havolasini yuborish
    const resetUrl = `http://localhost:3000/auth/reset-password?token=${resetToken}`;
    await this.sendEmail(
      email,
      'Parolni Tiklash',
      `Parolni tiklash uchun quyidagi havolaga o'ting: ${resetUrl}. Havola 1 soat davomida amal qiladi.`
    );

    return { message: 'Agar email mavjud bo\'lsa, parolni tiklash havolasi yuboriladi' };
  }

  async resetPassword(resetPasswordDto: ResetPasswordDto) {
    const { token, newPassword } = resetPasswordDto;

    const resetTokenHash = crypto.createHash('sha256').update(token).digest('hex');

    const user = await this.userRepository.findOne({
      where: { resetPasswordToken: resetTokenHash },
    });

   
    if (!user || new Date() > (user.resetPasswordExpiry ?? new Date())) {
  throw new BadRequestException('Token yaroqsiz yoki muddati tugagan');
}

    // Yangi parolni saqlash
    user.password = await bcrypt.hash(newPassword, 10);
    user.resetPasswordToken = null;
    user.resetPasswordExpiry = null;
    await this.userRepository.save(user);

    return { message: 'Parol muvaffaqiyatli o\'zgartirildi' };
  }

  async changePassword(userId: string, changePasswordDto: ChangePasswordDto) {
    const { oldPassword, newPassword } = changePasswordDto;

    const user = await this.userRepository.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('Foydalanuvchi topilmadi');
    }

    // Eski parolni tekshirish
    const isPasswordValid = await bcrypt.compare(oldPassword, user.password);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Eski parol noto\'g\'ri');
    }

    // Yangi parolni saqlash
    user.password = await bcrypt.hash(newPassword, 10);
    await this.userRepository.save(user);

    return { message: 'Parol muvaffaqiyatli o\'zgartirildi' };
  }
}
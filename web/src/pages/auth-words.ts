// The words of the sign-in pages, for staff, members and helpers alike: short, and in English and Spanish.
import { useSyncExternalStore } from 'react';
import { useSpanish } from '../lib/spanish';

const en = {
  greeting: 'It’s good to see you again',
  signIn: 'Sign in', signingIn: 'Sign in to SupportSync', email: 'Email', emailNeeded: 'Enter your email.', emailBad: 'Check your email address.',
  password: 'Password', passwordNeeded: 'Enter your password.', forgot: 'Forgot password?', cantSignIn: 'Member? Get help signing in',
  passkey: 'Use face or fingerprint', usePasskey: 'Your agency signs in with passkeys. Use yours to continue.', codeApp: 'From your authenticator app, or from your administrator.', codeAdmin: 'Your administrator gives you this code.', passkeyFailed: 'That did not work. Use your email and password.',
  wrong: 'Email or password is incorrect.', tooMany: 'Too many tries. Wait a few minutes.', locked: 'Too many tries. Wait a few minutes, or reset your password.', offline: 'No connection. Try again.', failed: 'Could not sign in. Try again.',
  kept: 'What you typed is saved.', idle: 'You were signed out after 30 minutes without use. Sign in again.', ended: 'For your safety, we signed you out. Sign in again.',
  twoStep: 'Two-step sign-in', appCode: 'Enter the 6-digit code from your authenticator app.', textCode: 'We texted you a code. It works for 10 minutes.', backupOnce: 'Each backup code works once.',
  code: 'Code', backupCode: 'Backup code', codeNeeded: 'Enter the code.', codeShort: 'Enter the 6 digits.', codeWrong: 'That code did not work.', codeExpired: 'That took too long. Start again.',
  remember: (days: number) => `Do not ask on this device for ${days} days`, verify: 'Continue',
  useBackup: 'Use a backup code', useApp: 'Use the app code', again: 'Send a new code', sent: 'Code sent.', startAgain: 'Start again',
  reset: 'Reset password', sendLink: 'Send me a link', linkSent: 'Check your email', linkSentWhy: 'If that email has an account, a link is on its way. It works once, for 30 minutes.', linkFailed: 'Could not send the link. Try again.', back: 'Back to sign in',
  choosePassword: 'Choose a new password', newPassword: 'New password', passwordRule: 'At least 12 characters.', passwordLong: '128 characters at most.', confirm: 'Type it again', confirmNeeded: 'Type the password again.', different: 'The passwords do not match.',
  changePassword: 'Change password', changed: 'Password changed', changedWhy: 'Other devices are signed out.', linkDead: 'This link has expired', linkDeadWhy: 'Links work once, for 30 minutes.', newLink: 'Send a new link', changeFailed: 'Could not change the password. Try again.',
  choose: 'Where do you want to go?', staff: 'Staff workspace', staffWhy: 'Work for your agency', member: 'Member website', memberWhy: 'Your own care, or someone you help', console: 'SupportSync console', consoleWhy: 'Run SupportSync', switchLater: 'You can switch later from your account menu.', signOut: 'Sign out',
  sso: 'Single sign-on', ssoWhy: 'Sign in with the account your agency gave you.', workEmail: 'Work email', ssoNone: 'No agency uses single sign-on with this email. Sign in another way.', ssoWait: 'Signing you in…', ssoClose: 'You can close this window.', otherWay: 'Sign in another way', signInWith: (name: string) => `Sign in with ${name}`,
  ssoNeeded: 'Your agency uses single sign-on. Sign in with your work account.', ssoElsewhere: 'Sign in with your passkey to open this agency.', confirmKey: 'Confirm that it is you with your face, fingerprint or device PIN.', firstKey: 'Add a passkey to continue. Next time you confirm with your face, fingerprint or device PIN.', addKey: 'Add passkey', askAdmin: 'Ask your administrator to reset how you sign in.', noPasskeys: 'This browser cannot use passkeys. Open SupportSync in a current version of Chrome, Edge, Safari or Firefox.',
  security: 'Security', accessibility: 'Accessibility', privacy: 'Health information is private.', language: 'Language',
};
const es: typeof en = {
  greeting: 'Qué gusto verle de nuevo',
  signIn: 'Iniciar sesión', signingIn: 'Inicie sesión en SupportSync', email: 'Correo electrónico', emailNeeded: 'Escriba su correo.', emailBad: 'Revise su correo electrónico.',
  password: 'Contraseña', passwordNeeded: 'Escriba su contraseña.', forgot: '¿Olvidó su contraseña?', cantSignIn: '¿Es miembro? Ayuda para entrar',
  passkey: 'Usar rostro o huella', usePasskey: 'Su agencia entra con llaves de acceso. Use la suya para continuar.', codeApp: 'De su aplicación de autenticación, o de su administrador.', codeAdmin: 'Su administrador le da este código.', passkeyFailed: 'Eso no funcionó. Use su correo y contraseña.',
  wrong: 'El correo o la contraseña no son correctos.', tooMany: 'Demasiados intentos. Espere unos minutos.', locked: 'Demasiados intentos. Espere unos minutos o cambie su contraseña.', offline: 'Sin conexión. Intente de nuevo.', failed: 'No se pudo entrar. Intente de nuevo.',
  kept: 'Lo que escribió está guardado.', idle: 'Se cerró su sesión tras 30 minutos sin uso. Entre de nuevo.', ended: 'Por su seguridad, cerramos su sesión. Entre de nuevo.',
  twoStep: 'Verificación en dos pasos', appCode: 'Escriba el código de 6 dígitos de su aplicación de autenticación.', textCode: 'Le enviamos un código por mensaje de texto. Sirve por 10 minutos.', backupOnce: 'Cada código de respaldo sirve una vez.',
  code: 'Código', backupCode: 'Código de respaldo', codeNeeded: 'Escriba el código.', codeShort: 'Escriba los 6 dígitos.', codeWrong: 'Ese código no funcionó.', codeExpired: 'Pasó demasiado tiempo. Empiece de nuevo.',
  remember: (days: number) => `No preguntar en este dispositivo por ${days} días`, verify: 'Continuar',
  useBackup: 'Usar un código de respaldo', useApp: 'Usar el código de la aplicación', again: 'Enviar otro código', sent: 'Código enviado.', startAgain: 'Empezar de nuevo',
  reset: 'Restablecer contraseña', sendLink: 'Enviarme un enlace', linkSent: 'Revise su correo', linkSentWhy: 'Si ese correo tiene una cuenta, le enviamos un enlace. Sirve una vez, por 30 minutos.', linkFailed: 'No se pudo enviar el enlace. Intente de nuevo.', back: 'Volver a iniciar sesión',
  choosePassword: 'Elija una contraseña nueva', newPassword: 'Contraseña nueva', passwordRule: 'Al menos 12 caracteres.', passwordLong: 'Máximo 128 caracteres.', confirm: 'Escríbala otra vez', confirmNeeded: 'Escriba la contraseña otra vez.', different: 'Las contraseñas no son iguales.',
  changePassword: 'Cambiar contraseña', changed: 'Su contraseña cambió', changedWhy: 'Se cerró la sesión en otros dispositivos.', linkDead: 'Este enlace venció', linkDeadWhy: 'Los enlaces sirven una vez, por 30 minutos.', newLink: 'Enviar otro enlace', changeFailed: 'No se pudo cambiar la contraseña. Intente de nuevo.',
  choose: '¿A dónde quiere ir?', staff: 'Área del personal', staffWhy: 'Su trabajo en la agencia', member: 'Sitio web para miembros', memberWhy: 'Su propia atención, o alguien a quien ayuda', console: 'Consola de SupportSync', consoleWhy: 'Administrar SupportSync', switchLater: 'Puede cambiar después en el menú de su cuenta.', signOut: 'Cerrar sesión',
  sso: 'Inicio de sesión único', ssoWhy: 'Entre con la cuenta que le dio su agencia.', workEmail: 'Correo del trabajo', ssoNone: 'Ninguna agencia usa el inicio de sesión único con este correo. Entre de otra forma.', ssoWait: 'Iniciando sesión…', ssoClose: 'Puede cerrar esta ventana.', otherWay: 'Entrar de otra forma', signInWith: (name: string) => `Entrar con ${name}`,
  ssoNeeded: 'Su agencia usa el inicio de sesión único. Entre con su cuenta del trabajo.', ssoElsewhere: 'Entre con su llave de acceso para abrir esta agencia.', confirmKey: 'Confirme que es usted con su rostro, huella o el PIN del dispositivo.', firstKey: 'Agregue una llave de acceso para continuar. La próxima vez confirmará con su rostro, huella o el PIN del dispositivo.', addKey: 'Agregar llave de acceso', askAdmin: 'Pida a su administrador que restablezca su forma de entrar.', noPasskeys: 'Este navegador no puede usar llaves de acceso. Abra SupportSync en una versión actual de Chrome, Edge, Safari o Firefox.',
  security: 'Seguridad', accessibility: 'Accesibilidad', privacy: 'La información de salud es privada.', language: 'Idioma',
};
export type Lang = 'en' | 'es';

/** The language this browser chose on the member website or here, else the browser's own. */
const signInLang = (): Lang => {
  const chosen = localStorage.getItem('ss-portal-lang');
  return chosen === 'es' || (!chosen && navigator.language.toLowerCase().startsWith('es')) ? 'es' : 'en';
};
const listeners = new Set<() => void>();
export const setSignInLang = (lang: Lang) => { localStorage.setItem('ss-portal-lang', lang); listeners.forEach((l) => l()); };
export function useSignInWords() {
  const lang = useSpanish('signin', useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, signInLang));
  return { lang, w: lang === 'es' ? es : en };
}

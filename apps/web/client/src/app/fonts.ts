import { Inter, Vujahday_Script } from 'next/font/google';

/** House UI typeface (variable, self-hosted at build time). */
export const inter = Inter({
    subsets: ['latin'],
    display: 'swap',
    variable: '--font-inter',
});

export const vujahdayScript = Vujahday_Script({
    weight: '400',
    subsets: ['latin'],
    display: 'swap',
});

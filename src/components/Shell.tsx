import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import {
  Avatar, Badge, Button, Caption1, mergeClasses, Menu, MenuDivider, MenuGroup, MenuGroupHeader, MenuItem, MenuList, MenuPopover, MenuTrigger, NavDrawer,
  NavDrawerBody, NavItem, NavSectionHeader, Text, makeStyles, tokens, MessageBar,
  MessageBarBody, MessageBarActions,
} from '@fluentui/react-components';
import {
  Home20Regular, Home20Filled, WrenchScrewdriver20Regular, WrenchScrewdriver20Filled, Box20Regular, Box20Filled,
  History20Regular, History20Filled, People20Regular, People20Filled, ShieldKeyhole20Regular, ShieldKeyhole20Filled,
  BookTemplate20Regular, BookTemplate20Filled, SignOut20Regular, ChevronDown16Regular, bundleIcon, Navigation20Regular,
  DocumentText20Regular, DocumentText20Filled, Receipt20Regular, Receipt20Filled, DataBarVertical20Regular, DataBarVertical20Filled,
  WeatherSunny20Regular, WeatherMoon20Regular, DesktopMac20Regular, Checkmark20Regular,
} from '@fluentui/react-icons';
import logo from '../assets/logo.png';
import logoWhite from '../assets/logo-white.png';
import { useTheme, type ThemeMode } from '../lib/theme';
import { useAuth } from '../lib/auth';
import { useRouter } from '../lib/router';
import { useConnection } from '../lib/connection';
import { useCatalogs } from '../lib/catalogs';
import { useCompact } from '../lib/media';
import { GlobalSearch } from './GlobalSearch';

const Home = bundleIcon(Home20Filled, Home20Regular);
const Wrench = bundleIcon(WrenchScrewdriver20Filled, WrenchScrewdriver20Regular);
const BoxI = bundleIcon(Box20Filled, Box20Regular);
const Quote = bundleIcon(DocumentText20Filled, DocumentText20Regular);
const Invoice = bundleIcon(Receipt20Filled, Receipt20Regular);
const Chart = bundleIcon(DataBarVertical20Filled, DataBarVertical20Regular);
const Hist = bundleIcon(History20Filled, History20Regular);
const PeopleI = bundleIcon(People20Filled, People20Regular);
const Shield = bundleIcon(ShieldKeyhole20Filled, ShieldKeyhole20Regular);
const Book = bundleIcon(BookTemplate20Filled, BookTemplate20Regular);

const useStyles = makeStyles({
  root: { display: 'grid', gridTemplateColumns: 'auto 1fr', gridTemplateRows: '1fr', height: '100dvh', overflow: 'hidden' },
  rootCompact: { gridTemplateColumns: '1fr' },
  nav: { gridRow: '1', height: '100%', minWidth: '240px', width: '240px' },
  main: { display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, backgroundColor: tokens.colorNeutralBackground2 },
  topbar: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px',
    padding: '8px 20px', '@media (max-width: 600px)': { padding: '8px 10px', gap: '8px' }, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, backgroundColor: tokens.colorNeutralBackground1,
  },
  content: { flex: 1, overflow: 'auto', padding: '20px 28px 28px', '@media (max-width: 600px)': { padding: '12px 12px 20px' } },
  userBtn: { display: 'flex', alignItems: 'center', gap: '8px' },
});

const THEMES: { mode: ThemeMode; label: string; icon: ReactElement }[] = [
  { mode: 'light', label: 'Claro', icon: <WeatherSunny20Regular /> },
  { mode: 'dark', label: 'Oscuro', icon: <WeatherMoon20Regular /> },
  { mode: 'system', label: 'Según el sistema', icon: <DesktopMac20Regular /> },
];

const ADMIN_ITEMS = [
  { value: '/usuarios', label: 'Usuarios', icon: <PeopleI />, perm: 'usuarios.admin' },
  { value: '/roles', label: 'Roles y permisos', icon: <Shield />, perm: 'usuarios.admin' },
  { value: '/catalogos', label: 'Catálogos y plantillas', icon: <Book />, perm: 'catalogos.admin' },
];

export function Shell({ children }: { children: ReactNode }) {
  const s = useStyles();
  const { profile, roleName, can, signOut } = useAuth();
  const { path, navigate } = useRouter();
  const conn = useConnection();
  const cat = useCatalogs();
  const compact = useCompact();
  const theme = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  // Al navegar en modo compacto se cierra el menú
  useEffect(() => setMenuOpen(false), [path]);
  // Al volver la conexión se reintenta lo que no cargó
  useEffect(() => {
    if (conn.online && cat.error) cat.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conn.online]);

  const root = '/' + (path.split('/')[1] ?? '');
  const adminItems = ADMIN_ITEMS.filter((i) => can(i.perm));

  return (
    <div className={mergeClasses(s.root, compact && s.rootCompact)}>
      <NavDrawer
        open={compact ? menuOpen : true}
        type={compact ? 'overlay' : 'inline'}
        onOpenChange={(_, d) => setMenuOpen(d.open)}
        className={s.nav}
        selectedValue={root}
        onNavItemSelect={(_, d) => navigate(d.value as string)}
      >
        <NavDrawerBody>
          <div style={{ padding: '14px 12px 18px' }}>
            <img src={theme.dark ? logoWhite : logo} alt="Nórdico Ingenieros" style={{ width: '100%', maxWidth: 200, display: 'block' }} />
            <Caption1 style={{ color: tokens.colorNeutralForeground3, marginLeft: 4 }}>Informes técnicos</Caption1>
            {import.meta.env.VITE_APP_ENV === 'desarrollo' && <Badge appearance="tint" color="warning" style={{ marginLeft: 8 }}>Desarrollo</Badge>}
          </div>
          <NavItem value="/" icon={<Home />}>Inicio</NavItem>
          {can('cotizaciones.consultar') && <NavItem value="/cotizaciones" icon={<Quote />}>Cotizaciones</NavItem>}
          <NavItem value="/servicios" icon={<Wrench />}>Servicios</NavItem>
          {can('facturas.consultar') && <NavItem value="/facturas" icon={<Invoice />}>Facturas</NavItem>}
          <NavItem value="/equipos" icon={<BoxI />}>Equipos</NavItem>
          <NavItem value="/historial" icon={<Hist />}>Historial de informes</NavItem>
          {can('reportes.consultar') && <NavItem value="/reportes" icon={<Chart />}>Reportes</NavItem>}
          {adminItems.length > 0 && <NavSectionHeader>Administración</NavSectionHeader>}
          {adminItems.map((i) => (
            <NavItem key={i.value} value={i.value} icon={i.icon}>{i.label}</NavItem>
          ))}
        </NavDrawerBody>
      </NavDrawer>

      <div className={s.main}>
        <header className={s.topbar}>
          {compact && <Button appearance="subtle" icon={<Navigation20Regular />} aria-label="Abrir menú" onClick={() => setMenuOpen(true)} />}
          <GlobalSearch />
          <Menu>
            <MenuTrigger>
              <Button appearance="subtle" icon={<ChevronDown16Regular />} iconPosition="after">
                <span className={s.userBtn}>
                  <Avatar name={profile?.full_name} size={24} />
                  {!compact && <Text weight="semibold">{profile?.full_name}</Text>}
                  {!compact && <Caption1>({roleName})</Caption1>}
                </span>
              </Button>
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem disabled>DNI {profile?.dni}{profile?.email ? ` · ${profile.email}` : ''}</MenuItem>
                <MenuDivider />
                <MenuGroup>
                  <MenuGroupHeader>Tema</MenuGroupHeader>
                  {THEMES.map((t) => (
                    <MenuItem key={t.mode} icon={t.icon} persistOnClick onClick={() => theme.setMode(t.mode)}
                      secondaryContent={theme.mode === t.mode ? <Checkmark20Regular /> : undefined}>
                      {t.label}
                    </MenuItem>
                  ))}
                </MenuGroup>
                <MenuDivider />
                <MenuItem icon={<SignOut20Regular />} onClick={signOut}>Cerrar sesión</MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>
        </header>
        {!conn.online && (
          <MessageBar intent="error" layout="singleline" style={{ borderRadius: 0 }}>
            <MessageBarBody>
              Sin conexión a Internet. No se pueden guardar ni consultar datos de la nube.
            </MessageBarBody>
            <MessageBarActions>
              <Button size="small" onClick={conn.retry}>Reintentar ahora</Button>
            </MessageBarActions>
          </MessageBar>
        )}
        {conn.online && cat.error && (
          <MessageBar intent="warning" layout="singleline" style={{ borderRadius: 0 }}>
            <MessageBarBody>
              No se pudieron cargar las listas de clientes, sedes o usuarios; algunos nombres o filtros pueden faltar.
            </MessageBarBody>
            <MessageBarActions>
              <Button size="small" onClick={() => void cat.reload()}>Reintentar</Button>
            </MessageBarActions>
          </MessageBar>
        )}
        <main className={s.content}>{children}</main>
      </div>
    </div>
  );
}

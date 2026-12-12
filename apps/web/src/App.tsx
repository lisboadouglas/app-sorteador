import { Link, Route, Routes } from 'react-router';
import { OrganizerLayout, ParticipantLayout, PublicLayout } from './components/Layout';
import { PageHeading } from './components/ui';
import { Dashboard } from './pages/Dashboard';
import { EventPanel } from './pages/EventPanel';
import { Landing } from './pages/Landing';
import { Match } from './pages/Match';
import { NewEvent } from './pages/NewEvent';
import { Privacy } from './pages/Privacy';
import { PublicEvent } from './pages/PublicEvent';
import { ResetPassword } from './pages/ResetPassword';
import { ResetPin } from './pages/ResetPin';
import { Verify } from './pages/Verify';
import { Wishes } from './pages/Wishes';
import { RequireOrganizer, RequireParticipant } from './session';

function NotFound() {
  return (
    <div className="card state-card">
      <PageHeading title="Página não encontrada">Página não encontrada</PageHeading>
      <p>O endereço que você abriu não existe.</p>
      <Link className="btn btn-secondary" to="/">
        Ir para o início
      </Link>
    </div>
  );
}

export function App() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Landing />} />
        <Route path="/privacidade" element={<Privacy />} />
        <Route path="/verificar" element={<Verify />} />
        <Route path="/redefinir-senha" element={<ResetPassword />} />
        <Route path="/e/:publicToken" element={<PublicEvent />} />
        <Route path="/e/:publicToken/redefinir-pin" element={<ResetPin />} />
        <Route path="*" element={<NotFound />} />
      </Route>
      <Route element={<RequireOrganizer />}>
        <Route element={<OrganizerLayout />}>
          <Route path="/painel" element={<Dashboard />} />
          <Route path="/painel/novo" element={<NewEvent />} />
          <Route path="/painel/:id" element={<EventPanel />} />
        </Route>
      </Route>
      <Route path="/e/:publicToken" element={<RequireParticipant />}>
        <Route element={<ParticipantLayout />}>
          <Route path="minha-lista" element={<Wishes />} />
          <Route path="meu-amigo" element={<Match />} />
        </Route>
      </Route>
    </Routes>
  );
}

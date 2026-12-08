<?php

namespace Tests\Feature;

use App\Models\Hero;
use App\Models\Role;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\File;
use Tests\TestCase;

class HeroSlidesTest extends TestCase
{
    use RefreshDatabase;

    /** Slide files this test put in public/uploads/heroes/slides, removed in tearDown. */
    private array $createdFiles = [];

    protected function setUp(): void
    {
        parent::setUp();

        // Sanctum only starts a session for API requests coming from the SPA's own domain.
        $this->withHeaders(['Referer' => 'http://localhost', 'Origin' => 'http://localhost']);
    }

    protected function tearDown(): void
    {
        foreach ($this->createdFiles as $path) {
            File::delete(public_path($path));
        }

        parent::tearDown();
    }

    private function adminUser(): User
    {
        $user = User::factory()->create();
        $role = Role::query()->firstOrCreate(['slug' => 'super-admin'], ['name' => 'Super Admin']);
        $user->roles()->attach($role);

        return $user;
    }

    /** A hero with saved slides, each backed by a real file on disk. */
    private function heroWithSlides(int $count): Hero
    {
        $hero = Hero::query()->create(['title' => 'Brands for', 'description' => 'Hero copy']);
        File::ensureDirectoryExists(public_path('uploads/heroes/slides'));

        for ($i = 1; $i <= $count; $i++) {
            $path = 'uploads/heroes/slides/test_' . uniqid() . "_{$i}_slide.jpg";
            File::put(public_path($path), 'image bytes');
            $this->createdFiles[] = $path;

            $hero->slides()->create(['image' => $path, 'sort_order' => $i]);
        }

        return $hero->load('slides');
    }

    /** The form data the page builder sends for a hero update. */
    private function heroForm(array $extra = []): array
    {
        return [
            '_method' => 'PUT',
            'title' => 'Brands for',
            'description' => 'Hero copy',
            ...$extra,
        ];
    }

    public function test_removing_every_saved_slide_deletes_them_and_their_files(): void
    {
        $hero = $this->heroWithSlides(2);
        $paths = $hero->slides->pluck('image')->all();

        // All slides removed in the editor: no existing_slide_ids are sent at all.
        $this->actingAs($this->adminUser())
            ->post("/api/heroes/{$hero->id}", $this->heroForm(['sync_slides' => '1']))
            ->assertOk()
            ->assertJsonCount(0, 'slides');

        $this->assertDatabaseMissing('hero_slides', ['hero_id' => $hero->id]);
        foreach ($paths as $path) {
            $this->assertFileDoesNotExist(public_path($path));
        }
    }

    public function test_removing_some_slides_keeps_the_rest(): void
    {
        $hero = $this->heroWithSlides(3);
        [$first, $second, $third] = $hero->slides->all();

        $this->actingAs($this->adminUser())
            ->post("/api/heroes/{$hero->id}", $this->heroForm([
                'sync_slides' => '1',
                'existing_slide_ids' => [$second->id],
                'existing_slide_orders' => [$second->id => 1],
            ]))
            ->assertOk()
            ->assertJsonCount(1, 'slides')
            ->assertJsonPath('slides.0.id', $second->id);

        $this->assertDatabaseMissing('hero_slides', ['id' => $first->id]);
        $this->assertDatabaseMissing('hero_slides', ['id' => $third->id]);
        $this->assertFileDoesNotExist(public_path($first->image));
        $this->assertFileExists(public_path($second->image));
    }

    public function test_an_update_without_the_slide_list_leaves_slides_alone(): void
    {
        // The standalone hero edit page only sends the hero's own fields.
        $hero = $this->heroWithSlides(2);

        $this->actingAs($this->adminUser())
            ->post("/api/heroes/{$hero->id}", $this->heroForm())
            ->assertOk()
            ->assertJsonCount(2, 'slides');
    }

    public function test_replacing_a_slide_saves_the_on_screen_order(): void
    {
        // On screen: [new upload, saved slide] after the other saved slide was removed.
        $hero = $this->heroWithSlides(2);
        [$removed, $kept] = $hero->slides->all();

        $response = $this->actingAs($this->adminUser())
            ->post("/api/heroes/{$hero->id}", $this->heroForm([
                'sync_slides' => '1',
                'existing_slide_ids' => [$kept->id],
                'existing_slide_orders' => [$kept->id => 2],
                'slides' => [UploadedFile::fake()->image('new.jpg')],
                'slide_orders' => [1],
            ]))
            ->assertOk()
            ->assertJsonCount(2, 'slides');

        $slides = $response->json('slides');
        $this->createdFiles[] = $slides[0]['image'];

        $this->assertNotSame($kept->id, $slides[0]['id'], 'The new upload should come first.');
        $this->assertSame($kept->id, $slides[1]['id']);
        $this->assertDatabaseMissing('hero_slides', ['id' => $removed->id]);
    }
}
